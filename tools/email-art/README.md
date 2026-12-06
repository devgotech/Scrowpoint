# Email illustrations

The isometric illustrations at the top of Scrowpoint's emails, one per email
category. Each is a small real object whose working is what the email is about:

| Category | Object |
|---|---|
| security | a key in a pin-tumbler lock, every pin at the shear line |
| orders | a parcel on a roller conveyor under a scanner arch |
| payments | coin stacks in a counting tray |
| verification | an ID card on a scan bed under a document camera |
| disputes | a balance scale, its pointer at the centre |
| support | a counter bell beside a ticket spike |
| onboarding | a mailbox with its flag raised |
| internal | a warning beacon on a switch box |

They are drawn as SVG with the anatomy kit (copied into `kit/`), in the
design system's colours: ink `#111113`, paper `#F8F7F4` and one orange
`#FF5A25` part per figure. Gmail and Outlook don't show SVG, so the SVGs are
rasterised to 2× PNG, which the backend embeds and attaches inline.

## Rebuilding

From the repository root:

```sh
node tools/email-art/build.mjs    # writes out/<name>.svg and out/sheet.html (a contact sheet)
node tools/email-art/render.mjs   # writes core-backend/internal/emails/art/<name>.png
```

`render.mjs` needs Chrome or Edge. It finds the usual install paths; otherwise
pass `--chrome "<path>"` or set `CHROME_PATH`.

`out/` is a build folder and isn't committed. The PNGs in
`core-backend/internal/emails/art` are, because the backend embeds them.

See `context_docs/7_email_architecture.md`, section 3a, for how the emails use them.
