"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, Download, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { paymentsApi } from "@/lib/api";

type PeriodChoice = "this-month" | "last-month" | "last-3-months" | "this-year" | "custom";
type Delivery = "download" | "email";

const MAX_DAYS = 366;

// Dates are "YYYY-MM-DD" days in Lagos, as the server counts them; the maths
// below works on those days in UTC so no time zone can shift them.
const lagosToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date()
  );
const toDate = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const toDay = (date: Date) => date.toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86_400_000) + 1;
/** "1 Dec 2026" */
const showDay = (day: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(toDate(day));

function presetPeriod(choice: Exclude<PeriodChoice, "custom">, today: string): { from: string; to: string } {
  const t = toDate(today);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  switch (choice) {
    case "this-month":
      return { from: toDay(new Date(Date.UTC(y, m, 1))), to: today };
    case "last-month":
      return { from: toDay(new Date(Date.UTC(y, m - 1, 1))), to: toDay(new Date(Date.UTC(y, m, 0))) };
    case "last-3-months": {
      // The three months up to today, e.g. 11 Sep to 10 Dec.
      const from = new Date(Date.UTC(y, m - 3, t.getUTCDate() + 1));
      return { from: toDay(from), to: today };
    }
    case "this-year":
      return { from: `${y}-01-01`, to: today };
  }
}

const PERIODS: { value: PeriodChoice; label: string }[] = [
  { value: "this-month", label: "This month" },
  { value: "last-month", label: "Last month" },
  { value: "last-3-months", label: "Last 3 months" },
  { value: "this-year", label: "This year" },
  { value: "custom", label: "Custom" },
];

const looksLikeEmail = (v: string) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v.trim());

function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * "Get a statement": pick a period, then download it (PDF or spreadsheet) or
 * have it emailed. Mount it with a new key each time it opens, so it starts
 * fresh. Statements always show real amounts, even when the wallet hides them.
 */
export function StatementDialog({
  open,
  onOpenChange,
  accountEmail,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Offered as the address; null while the profile loads or if it failed. */
  accountEmail: string | null;
}) {
  const [today] = useState(lagosToday);
  const [choice, setChoice] = useState<PeriodChoice>("this-month");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [delivery, setDelivery] = useState<Delivery>("download");

  const [downloading, setDownloading] = useState<"pdf" | "csv" | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<string | null>(null);

  // null: still the account's email.
  const [emailInput, setEmailInput] = useState<string | null>(null);
  const email = emailInput ?? accountEmail ?? "";
  const [emailError, setEmailError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);

  // The chosen period, or what's wrong with the custom dates.
  let period: { from: string; to: string } | null = null;
  let fromError: string | null = null;
  let toError: string | null = null;
  if (choice !== "custom") {
    period = presetPeriod(choice, today);
  } else if (customFrom && customTo) {
    if (customTo > today) toError = "Choose today or an earlier date.";
    else if (customFrom > customTo) toError = "Choose a date on or after the start date.";
    else if (daysBetween(customFrom, customTo) > MAX_DAYS) toError = "Choose a period of 12 months or less.";
    else period = { from: customFrom, to: customTo };
    if (customFrom > today) fromError = "Choose today or an earlier date.";
  }
  const busy = downloading !== null || sending;

  const resetResults = () => {
    setDownloadError(null);
    setDownloaded(null);
    setSendError(null);
    setSentMessage(null);
  };

  async function download(format: "pdf" | "csv") {
    if (!period) return;
    resetResults();
    setDownloading(format);
    const res = await paymentsApi.downloadStatement({ ...period, format });
    setDownloading(null);
    if (!res.ok) {
      setDownloadError(res.error);
      return;
    }
    saveFile(res.blob, res.filename);
    setDownloaded(format === "pdf" ? "Your PDF is downloading." : "Your spreadsheet is downloading.");
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!period || sending) return;
    resetResults();
    if (!looksLikeEmail(email)) {
      setEmailError("Enter an email address like name@example.com.");
      return;
    }
    setEmailError(null);
    setSending(true);
    const res = await paymentsApi.emailStatement({ ...period, email: email.trim() });
    setSending(false);
    if (!res.ok || !res.data) {
      setSendError(res.error || "We couldn't send the email. Please try again.");
      return;
    }
    setSentMessage(res.data.message || `Sent to ${res.data.sentTo}.`);
  }

  const elsewhere = accountEmail !== null && email.trim() !== "" && email.trim().toLowerCase() !== accountEmail.toLowerCase();

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Get a statement</DialogTitle>
          <DialogDescription className="text-sm">
            Every payout in the period, with what was kept for return and courier costs and where each one went.
          </DialogDescription>
        </DialogHeader>

        <ChoiceGroup legend="Period">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {PERIODS.map((p) => (
              <Choice
                key={p.value}
                name="statement-period"
                value={p.value}
                checked={choice === p.value}
                onChange={() => {
                  setChoice(p.value);
                  resetResults();
                }}
                title={p.label}
                description={p.value === "custom" ? "Up to 12 months" : `${showDay(presetPeriod(p.value, today).from)} to ${showDay(presetPeriod(p.value, today).to)}`}
              />
            ))}
          </div>
        </ChoiceGroup>

        {choice === "custom" && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="From" error={fromError ?? undefined}>
              <Input
                type="date"
                max={today}
                value={customFrom}
                onChange={(e) => {
                  setCustomFrom(e.target.value);
                  resetResults();
                }}
              />
            </Field>
            <Field label="To" error={toError ?? undefined}>
              <Input
                type="date"
                max={today}
                min={customFrom || undefined}
                value={customTo}
                onChange={(e) => {
                  setCustomTo(e.target.value);
                  resetResults();
                }}
              />
            </Field>
          </div>
        )}

        <ChoiceGroup legend="How do you want it?">
          <Choice
            name="statement-delivery"
            value="download"
            checked={delivery === "download"}
            onChange={() => {
              setDelivery("download");
              resetResults();
            }}
            title="Download"
          />
          <Choice
            name="statement-delivery"
            value="email"
            checked={delivery === "email"}
            onChange={() => {
              setDelivery("email");
              resetResults();
            }}
            title="Email it to me"
          />
        </ChoiceGroup>

        {delivery === "download" ? (
          <div className="space-y-3">
            {!period && choice === "custom" && !toError && !fromError && (
              <p className="text-sm text-ink-medium">Choose the start and end dates first.</p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                leadingIcon={<Download />}
                loading={downloading === "pdf"}
                disabled={!period || (busy && downloading !== "pdf")}
                onClick={() => void download("pdf")}
              >
                Download PDF
              </Button>
              <Button
                variant="secondary"
                leadingIcon={<Download />}
                loading={downloading === "csv"}
                disabled={!period || (busy && downloading !== "csv")}
                onClick={() => void download("csv")}
              >
                Download spreadsheet (CSV)
              </Button>
            </div>
            {downloadError && (
              <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
                {downloadError}
              </p>
            )}
            {downloaded && (
              <p role="status" className="text-sm text-ink-medium">
                {downloaded}
              </p>
            )}
          </div>
        ) : (
          <form onSubmit={send} noValidate className="space-y-4">
            <Field
              label="Email address"
              error={emailError ?? undefined}
              hint={
                elsewhere ? (
                  <>
                    We&apos;ll send a PDF and a spreadsheet. We&apos;ll also let {accountEmail} know.
                  </>
                ) : (
                  "We'll send a PDF and a spreadsheet."
                )
              }
            >
              <Input
                type="email"
                autoComplete="email"
                inputMode="email"
                value={email}
                onChange={(e) => {
                  setEmailInput(e.target.value);
                  setEmailError(null);
                  setSentMessage(null);
                  setSendError(null);
                }}
              />
            </Field>
            {!period && choice === "custom" && !toError && !fromError && (
              <p className="text-sm text-ink-medium">Choose the start and end dates first.</p>
            )}
            <Button type="submit" leadingIcon={<Send />} loading={sending} disabled={!period}>
              Send
            </Button>
            {sendError && (
              <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
                {sendError}
              </p>
            )}
            {sentMessage && (
              <p role="status" className="flex items-start gap-2 text-sm font-medium text-trust-strong">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {sentMessage}
              </p>
            )}
          </form>
        )}

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
