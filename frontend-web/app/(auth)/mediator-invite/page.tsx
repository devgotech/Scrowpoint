"use client";

import { homeHref } from "@/lib/launch-mode";
import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { normalizeRole, useAuth } from "@/components/providers/AuthContext";
import { MinimalistAuthFooter } from "@/components/footers";
import { authApi, markAuthSession } from "@/lib/api";

/**
 * Route: /mediator-invite?token=… — accepts any staff invitation (mediator or
 * support agent). The token decides the role; the path keeps its old name so
 * links already sent keep working.
 */
export default function MediatorInvitationPage() {
  return (
    <Suspense fallback={null}>
      <MediatorInvitationForm />
    </Suspense>
  );
}

function MediatorInvitationForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { setUser } = useAuth();
  const token = searchParams.get("token") || "";
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const acceptInvitation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    const result = await authApi.acceptMediatorInvitation({ token, name, password });
    setIsSubmitting(false);

    const user = result.data?.user;
    const authToken = result.data?.token || result.data?.access_token;
    if (!result.ok || !user || !authToken) {
      setError(result.error || "Unable to activate this account.");
      return;
    }

    // The backend set the httpOnly session cookie; keep only the signed-in flag.
    markAuthSession();
    const role = normalizeRole(user.role);
    setUser({
      id: user.id,
      email: user.email,
      name: user.name || name,
      role,
      phone: user.phone,
      kycStatus: "pending",
      emailVerifiedAt: user.emailVerifiedAt || new Date().toISOString(),
    });
    router.replace(role === "support" ? "/admin/support" : role === "admin" ? "/admin" : "/admin/disputes");
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col justify-between antialiased font-secondary">
      <div className="w-full border-b border-ink-faint bg-surface py-3.5 px-4 sm:px-6">
        <div className="mx-auto max-w-md flex items-center justify-between">
          <Link
            href={homeHref()}
            className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-[0.12em] text-ink/65 hover:text-accent-orange"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Marketplace</span>
          </Link>
          <span className="font-primary text-xl font-extrabold tracking-[-0.05em]">
            SCROWPOINT<span className="text-accent-orange">.</span>
          </span>
        </div>
      </div>

      <main className="my-auto w-full max-w-md self-center px-4 py-10 sm:px-6">
        <h1 className="font-primary text-2xl font-bold tracking-[-0.04em]">
          Set up your Scrowpoint staff account
        </h1>
        <p className="mt-2 text-sm text-ink/65">
          You&apos;ve been invited to join the Scrowpoint team. Choose your name and a password to get started.
        </p>

        {!token ? (
          <p role="alert" className="mt-6 border border-red-700/25 bg-surface p-4 text-sm text-red-700 rounded-card">
            This invitation link is missing its token. Ask an administrator for a new link.
          </p>
        ) : (
          <form onSubmit={acceptInvitation} className="mt-6 space-y-4">
            <label className="block space-y-1.5 text-sm font-medium">
              <span>Full name</span>
              <input
                required
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="w-full border border-ink/20 bg-surface px-3 py-2.5 outline-none focus:border-accent-orange rounded-card"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">
              <span>Password</span>
              <input
                required
                type="password"
                minLength={12}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full border border-ink/20 bg-surface px-3 py-2.5 outline-none focus:border-accent-orange rounded-card"
              />
              <span className="block text-xs font-normal text-ink/60">
                Use at least 12 characters.
              </span>
            </label>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full bg-ink px-4 py-3 text-sm font-bold text-white hover:bg-accent-orange disabled:opacity-60"
            >
              {isSubmitting ? "Activating account…" : "Activate staff account"}
            </button>
          </form>
        )}
      </main>

      <MinimalistAuthFooter />
    </div>
  );
}
