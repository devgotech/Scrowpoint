# Branching and release workflow

The release path is `dev` → `staging` → `main`. GitHub Actions checks the Go
backend, frontend, and media service before promotion. Render deploys the Go API
(production from `main`, staging from `staging`); Vercel
deploys the Next.js frontend (Production from `main`, a Preview from `staging`).

| Branch | Frontend (Vercel) | Go API (Render) | Database (Neon) | Files (Cloudflare R2) | Payments / KYC |
|---|---|---|---|---|---|
| `dev` | `localhost:3000` | `localhost:8080`, or staging via `npm run dev:staging` | local Postgres (Docker) or a Neon dev branch | local disk or the staging buckets | Paystack test, Smile ID sandbox |
| `staging` | `staging.scrowpoint.com` | `api-staging.scrowpoint.com` (`scrowpoint-api-staging`) | Neon staging branch | `scrowpoint-staging-*` buckets, `media-staging.scrowpoint.com` | Paystack test, Smile ID sandbox |
| `main` | `www.scrowpoint.com` | `api.scrowpoint.com` (`scrowpoint-api`) | Neon production branch | `scrowpoint-production-*` buckets, `media.scrowpoint.com` | Paystack live, Smile ID production |

Staging must never share the production API, database, `JWT_SECRET`, R2
buckets or live Paystack keys — otherwise testing on staging changes real
users' escrow data.

DNS for `scrowpoint.com` is managed in **Cloudflare** (the domain is registered
at Namecheap, but its nameservers point to Cloudflare). The `api` and
`api-staging` records are CNAMEs to the Render services and must stay
**DNS only** (grey cloud) so Render can issue their certificates.

The frontend reaches the API only through its own `/api/*` path, which Vercel
forwards to `CORE_BACKEND_URL`. Set it per Vercel environment (Production →
`https://api.scrowpoint.com`; Preview for `staging` →
`https://api-staging.scrowpoint.com`) and redeploy after changing it, because
it is read at build time. This same-origin path is what lets the httpOnly
`sp_token` sign-in cookie work.

## What happens automatically

1. A push to `dev` runs the **Quality Gates** workflow: Go race tests, vet and build;
   frontend lint and build; Python media-service tests; and a dependency
   vulnerability audit (govulncheck, `npm audit`, `pip-audit`). **CodeQL**
   security analysis also runs on every push and on PRs into `main`.
2. After those checks pass, **Promote dev to staging** opens or updates a PR
   from `dev` to `staging` and enables auto-merge **with a merge commit**.
   GitHub merges it only after the required `Quality Gates` and CodeQL checks
   pass. Those are the push runs on `dev` for the same commit, so the PR usually
   merges as soon as it opens. Pull requests into `staging` start no runs of
   their own (one would begin after the PR had closed and fail at once), so
   only `dev` (or `main`, for a back-merge) can be merged into `staging`: any
   other branch has no `Quality Gates` result and stays blocked. Render
   redeploys the staging API and Vercel rebuilds the staging site.
3. Test on `staging.scrowpoint.com`, then open a PR from `staging` to `main`.
   **Quality Gates** and CodeQL run on it; review the diff yourself and merge
   once it is green, using **Create a merge commit**.
4. Create a GitHub release for what just reached production (see
   [Releases](#releases) below).

## Releases

A release is a git tag (`v2.10.0`) on a commit on `main` plus a page of notes.
It records exactly what is live, so you can compare versions
(`git diff v2.9.0 v2.10.0`) or roll back to a known-good tag. It does not deploy
anything: Render and Vercel already deploy every change to `main`.

Create one **every time a `staging` → `main` PR is merged**, and after a hotfix
reaches `main`:

1. Pick the version (`MAJOR.MINOR.PATCH`): **patch** for fixes only, **minor**
   for new features, **major** for breaking changes, such as API changes that
   break existing clients.
2. On `dev`, move the `## [Unreleased]` entries in `CHANGELOG.md` under a new
   heading, `## [X.Y.Z] — YYYY-MM-DD`, with a one-line `###` summary. Leave an
   empty `## [Unreleased]` above it. Commit and push; it reaches `main` with the
   next promotion.
3. Create the release on `main`'s merge commit (use the **full** commit hash;
   the API rejects short ones):

   ```bash
   git fetch origin
   awk '/^## \[X\.Y\.Z\]/{f=1;next} f&&/^## \[/{exit} f' CHANGELOG.md | sed '/^---$/d' > notes.md
   gh release create vX.Y.Z --target "$(git rev-parse origin/main)" \
     --title "vX.Y.Z — <summary>" --notes-file notes.md --latest
   ```

   Or on GitHub: **Releases → Draft a new release**, type the new tag, set the
   target to `main`, paste the changelog section and publish.
4. Check that the tag points at the merge commit that is live
   (`git rev-list -n1 vX.Y.Z` should equal `git rev-parse origin/main`) and
   that `https://api.scrowpoint.com/health` returns 200.

Never move or delete a published tag; if a release is wrong, publish the next
patch version.

### Always merge promotions with a merge commit, never squash

Squashing a `dev` → `staging` (or `staging` → `main`) PR copies the changes but
not `dev`'s history, so Git sees the two branches as having edited the same
lines independently and **every later promotion conflicts**. Merge commits keep
the histories joined. Rebase-merging has the same problem as squashing.

The promotion workflow is triggered by `workflow_run`, so GitHub always runs
the copy of `.github/workflows/promote-dev-to-staging.yml` on the **default
branch (`main`)**, not the one on `dev`. Changes to that workflow only take
effect once they reach `main`.

If a promotion PR shows conflicts after an old squash merge, merge `staging`
into `dev` keeping `dev`'s files (`git merge -s ours origin/staging`), after
checking that `staging` has no changes of its own, and push `dev`. Do not use
the web editor or "Fix with Copilot" on a promotion conflict: they can bring
back older code.

## Free security checks

All of these are free for public repositories and need no API keys.

| Check | Where | What it does | Blocks merges? |
|---|---|---|---|
| Dependency audit | `quality-gates.yml` → `dependency-audit` | govulncheck (Go vulnerabilities your code actually calls), `npm audit` (high/critical in production deps), `pip-audit` | Yes — part of the required **Quality Gates** check |
| CodeQL | `codeql.yml` (on `dev`, `staging` and `main`) | Static security analysis of Go, TypeScript, Python and workflows (`security-extended` queries); weekly rescan | Yes — the code scanning ruleset on `staging` and `main` requires its results |
| Dependabot | `.github/dependabot.yml` | Weekly update PRs into `dev`; minor/patch grouped per ecosystem | No — you merge them |
| Secret scanning + push protection | Repository setting | Rejects pushes containing API keys or passwords | Yes, at push time |

When CodeQL flags something that is safe in practice (for example
`go/email-injection`, which has no way to recognise the recipient validation in
`core-backend/internal/services/smtp_email.go`), fix what can be fixed, then
dismiss the alert as **False positive** with a written reason in Security →
Code scanning. A pull request into `main` can only run CodeQL if `codeql.yml`
exists on its branch, which it now does on all three branches.

If the dependency audit fails, update the flagged package (`go get <module>@latest`,
`npm audit fix`, or raise the `requirements.txt` minimum), or wait for
Dependabot's PR. Keep the Go version in the workflows (`1.27.x`) and in
`core-backend/Dockerfile` (`golang:1.27-alpine`) in step when you upgrade Go.

## Testing locally against staging

The browser only calls same-origin `/api/*`; Next.js rewrites it server-side to
`CORE_BACKEND_URL`, so switching backends needs no CORS changes.

```bash
cp frontend-web/.env.example frontend-web/.env.local   # once, then fill in
npm --prefix frontend-web run dev:local     # local code + local Go API
npm --prefix frontend-web run dev:staging   # local code + staging Go API and data
```

`dev:staging` reads `STAGING_CORE_BACKEND_URL` from `frontend-web/.env.local`,
checks the API's `/health`, and refuses to point at the production API. Use it
to try frontend changes against real staging data before pushing. Note that
redirects generated by the backend (for example Paystack's return URL, from the
backend's `FRONTEND_BASE_URL`) still go to the staging site.

## One-time GitHub repository settings

In **Settings → Advanced Security** (Code security), enable:

- **Dependency graph**, **Dependabot alerts** and **Dependabot security updates**.
- **Secret scanning** and **Push protection**.
- Leave CodeQL **Default setup** off — this repository uses the advanced
  `codeql.yml` workflow, and the two cannot run together.

In **Settings → General → Pull Requests**, enable **Allow auto-merge** and
**Allow merge commits** (the promotion uses merge commits; see above).

In **Settings → Actions → General → Workflow permissions**, allow GitHub Actions
to create and approve pull requests. The promotion workflow uses the built-in
`GITHUB_TOKEN`; no personal access token or repository secret is needed.

Create branch rules (Settings → Rules → Rulesets, or Branches → Branch
protection rules) for `staging` and `main`:

- Require a pull request before merging and require the **Quality Gates**
  check.
- Code scanning gate (only available as a **ruleset**, not a classic branch
  protection rule): Settings → Rules → Rulesets → New branch ruleset, set
  Enforcement to **Active**, target `main` and `staging`, tick **Require code
  scanning results**, Add tool → **CodeQL** with Security alerts **High or
  higher** and Alerts **Errors**. CodeQL may only appear in the tool list after
  `codeql.yml` has run once on GitHub. Classic rules and rulesets apply together.
- For `main`, as the only collaborator you cannot approve your own PRs, so
  set required approvals to `0` and let the required check be the gate. Do
  not allow direct pushes, force pushes, or deletion. Keep yourself as a bypass
  actor only for genuine emergencies.
- For `staging`, do not require a human approval; keep the required pull request
  and status check so the automated promotion can merge after CI passes.

If GitHub branch rules have not been enabled, the workflows can run but GitHub
cannot enforce the required-check gates. Keep Render's production services
configured to deploy from `main`.

## Environment variables

Every key each service reads, with staging and production values side by side,
is in `render.yaml` (Render) and in the git-ignored `.env.all-services` /
`.env.deploy-guide.md` files kept locally. Webhook and callback URLs use the API
domains: `https://api-staging.scrowpoint.com/...` for staging and
`https://api.scrowpoint.com/...` for production (Smile ID:
`/api/kyc/smile/webhook`; Paystack: `/api/payments/paystack/webhook`).
