"use client";

import { useRef, useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle2, Clock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import {
  payoutAccountsApi,
  type BusinessType,
  type BusinessVerificationDTO,
  type PayoutAccountType,
} from "@/lib/api";
import { BUSINESS_TYPES, NIGERIAN_BANKS, businessPrefix } from "./walletUtils";

type Step = "owner" | "business" | "bank";

/**
 * Add a bank account, in short steps: whose name it's in, then (for a
 * business that isn't verified yet) the CAC business check, then the bank and
 * account number. The bank's account name is looked up as soon as all 10
 * digits are in, and checked against the seller's ID or business; the server
 * checks again when it's saved.
 *
 * Mount it with a new key each time it opens, so it starts fresh.
 */
export function AddBankDialog({
  open,
  onOpenChange,
  business,
  onBusinessChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  business: BusinessVerificationDTO | null;
  onBusinessChange: (business: BusinessVerificationDTO) => void;
  /** Called after the account is saved; reloads the list. */
  onSaved: () => Promise<void>;
}) {
  const [step, setStep] = useState<Step>("owner");
  const [accountType, setAccountType] = useState<PayoutAccountType>("personal");

  // Bank step
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [resolving, setResolving] = useState(false);
  const [preview, setPreview] = useState<{ accountName: string; matches: boolean } | null>(null);
  const [bankError, setBankError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const lookup = useRef(0);

  // Business step
  const [bizType, setBizType] = useState<BusinessType>("bn");
  const [bizNumber, setBizNumber] = useState("");
  const [bizName, setBizName] = useState("");
  const [bizError, setBizError] = useState<string | null>(null);
  const [bizChecking, setBizChecking] = useState(false);

  const businessVerified = business?.status === "verified";

  // Preview the bank's account name and whether it matches the verified name.
  // Only the latest lookup is shown, so a slow answer can't replace a newer one.
  async function resolveName(number: string, code: string) {
    const id = ++lookup.current;
    setPreview(null);
    setBankError(null);
    if (number.length !== 10 || !code) {
      setResolving(false);
      return;
    }
    setResolving(true);
    const res = await payoutAccountsApi.resolve({ accountNumber: number, bankCode: code, accountType });
    if (id !== lookup.current) return;
    setResolving(false);
    if (res.ok && res.data?.accountName) {
      setPreview({
        accountName: res.data.accountName,
        matches: accountType === "business" ? res.data.businessNameMatch : res.data.kycNameMatch,
      });
    } else {
      setBankError(res.error || "We couldn't find that account. Check the number and bank.");
    }
  }

  function continueFromOwner() {
    setStep(accountType === "business" && !businessVerified ? "business" : "bank");
    setPreview(null);
    setBankError(null);
    if (accountType === "personal" || businessVerified) void resolveName(accountNumber, bankCode);
  }

  // Check the seller's business with CAC (or send it for review).
  async function verifyBusiness() {
    setBizError(null);
    setBizChecking(true);
    const res = await payoutAccountsApi.verifyBusiness({
      businessType: bizType,
      registrationNumber: bizNumber,
      businessName: bizName,
    });
    setBizChecking(false);
    if (!res.ok || !res.data?.business) {
      setBizError(res.error || "We couldn't check this business. Please try again.");
      return;
    }
    onBusinessChange(res.data.business);
    if (res.data.business.status === "verified") setStep("bank");
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!preview || resolving) return;
    setSaving(true);
    setBankError(null);
    const res = await payoutAccountsApi.add({ accountNumber, bankCode, accountType });
    if (!res.ok || !res.data) {
      setSaving(false);
      setBankError(res.error || "Couldn't save this account.");
      return;
    }
    await onSaved();
    setSaving(false);
    onOpenChange(false);
  }

  const description =
    step === "owner"
      ? "We pay each order's money into it when the buyer accepts the item."
      : step === "business"
        ? "First, verify your business. It's one time: we look it up with the Corporate Affairs Commission (CAC), and you need to be listed as its owner, a director or a trustee."
        : accountType === "business"
          ? "We check the account name with your bank. It should match your business's name as registered with CAC."
          : "We check the account name with your bank. It should match the legal name on your verified ID.";

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && !bizChecking && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a bank account</DialogTitle>
          <DialogDescription className="text-sm">{description}</DialogDescription>
        </DialogHeader>

        {step === "owner" && (
          <>
            <ChoiceGroup legend="Whose name is it in?">
              <Choice
                name="account-owner"
                value="personal"
                checked={accountType === "personal"}
                onChange={() => setAccountType("personal")}
                title="Mine"
                description="In your own name, as on your ID"
              />
              <Choice
                name="account-owner"
                value="business"
                checked={accountType === "business"}
                onChange={() => setAccountType("business")}
                title="My business"
                description={
                  businessVerified && business
                    ? `In the name of ${business.businessName}`
                    : "In your business's name, registered with CAC"
                }
              />
            </ChoiceGroup>
            <DialogFooter>
              <Button variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={continueFromOwner}>Continue</Button>
            </DialogFooter>
          </>
        )}

        {step === "business" && (
          <>
            {business?.status === "review" ? (
              <div className="flex items-start gap-3 rounded-ui border border-state-warning/50 bg-state-warning/15 p-4 text-sm text-ink/80">
                <Clock className="mt-0.5 size-4 shrink-0 text-state-warning-strong" aria-hidden="true" />
                <p>
                  We&apos;re checking <strong>{business.businessName}</strong> ({businessPrefix(business.businessType)}{" "}
                  {business.registrationNumber}) with CAC. You can add its bank account once it&apos;s confirmed,
                  usually within one working day.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {business?.status === "rejected" && (
                  <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
                    We couldn&apos;t confirm {business.businessName}. Check the details and try again.
                  </p>
                )}
                <Field label="Business type">
                  <Select value={bizType} onChange={(e) => setBizType(e.target.value as BusinessType)}>
                    {BUSINESS_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="CAC registration number">
                  <Input
                    value={bizNumber}
                    maxLength={16}
                    autoComplete="off"
                    onChange={(e) => setBizNumber(e.target.value.toUpperCase())}
                    placeholder={`e.g. ${businessPrefix(bizType)} 1234567`}
                  />
                </Field>
                <Field label="Registered business name" hint="As on your CAC certificate" error={bizError ?? undefined}>
                  <Input
                    value={bizName}
                    maxLength={160}
                    autoComplete="organization"
                    onChange={(e) => setBizName(e.target.value)}
                  />
                </Field>
              </div>
            )}
            <DialogFooter>
              <Button variant="secondary" onClick={() => setStep("owner")} disabled={bizChecking}>
                Back
              </Button>
              {business?.status === "review" ? (
                <Button onClick={() => onOpenChange(false)}>Close</Button>
              ) : (
                <Button
                  onClick={verifyBusiness}
                  loading={bizChecking}
                  disabled={bizNumber.trim().length < 2 || bizName.trim().length < 3}
                >
                  {bizChecking ? "Checking with CAC…" : "Check with CAC"}
                </Button>
              )}
            </DialogFooter>
          </>
        )}

        {step === "bank" && (
          <form onSubmit={save} className="grid gap-5">
            {accountType === "business" && business?.status === "verified" && (
              <div className="flex items-start gap-3 rounded-ui border border-trust/40 bg-trust/10 p-4 text-sm">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-trust-strong" aria-hidden="true" />
                <p>
                  <span className="block font-semibold text-ink">{business.businessName}</span>
                  <span className="text-ink-medium">
                    {businessPrefix(business.businessType)} {business.registrationNumber} · verified with CAC
                  </span>
                </p>
              </div>
            )}

            <Field label="Bank">
              <Select
                value={bankCode}
                placeholder="Choose your bank"
                onChange={(e) => {
                  setBankCode(e.target.value);
                  void resolveName(accountNumber, e.target.value);
                }}
              >
                {NIGERIAN_BANKS.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Account number" hint="10 digits" error={bankError ?? undefined}>
              <Input
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                value={accountNumber}
                className="tabular-nums tracking-wide"
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, "").slice(0, 10);
                  setAccountNumber(digits);
                  void resolveName(digits, bankCode);
                }}
              />
            </Field>

            <div aria-live="polite">
              {resolving && (
                <p className="flex items-center gap-2 text-sm text-ink-medium">
                  <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  Checking the account name with your bank…
                </p>
              )}
              {!resolving && accountNumber.length === 10 && !bankCode && (
                <p className="text-sm text-ink-medium">Choose your bank to check the account name.</p>
              )}
              {preview && !resolving && (
                <div
                  className={
                    preview.matches
                      ? "flex items-start gap-3 rounded-ui border border-trust/40 bg-trust/10 p-4"
                      : "flex items-start gap-3 rounded-ui border border-state-warning/50 bg-state-warning/15 p-4"
                  }
                >
                  {preview.matches ? (
                    <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-trust-strong" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="mt-0.5 size-5 shrink-0 text-state-warning-strong" aria-hidden="true" />
                  )}
                  <div className="text-sm">
                    <p>
                      <span className="font-semibold text-ink">{preview.accountName}</span>
                      <span className="text-ink-medium"> · </span>
                      <span className={preview.matches ? "font-medium text-trust-strong" : "font-medium text-state-warning-strong"}>
                        {accountType === "business"
                          ? preview.matches
                            ? "matches your verified business"
                            : "doesn't match your verified business"
                          : preview.matches
                            ? "matches your ID"
                            : "doesn't match the name on your ID"}
                      </span>
                    </p>
                    {!preview.matches && (
                      <p className="mt-1 text-ink-medium">You can still save it, but payouts to it wait for a manual check.</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            <DialogFooter>
              <Button variant="secondary" onClick={() => setStep("owner")} disabled={saving}>
                Back
              </Button>
              <Button type="submit" loading={saving} disabled={!preview || resolving}>
                Save account
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
