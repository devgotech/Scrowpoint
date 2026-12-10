"use client";

import * as React from "react";
import { ArrowRight, Plus, Trash2 } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, ChoiceGroup, Choice } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/dialog";
import { LoadError, ListSkeleton, CardGridSkeleton } from "@/components/ui/states";
import { PageHeading } from "@/components/ui/page-heading";
import { EmptyState } from "@/components/EmptyState";

/** R0 preview: every shared part in every state. Not linked from the app. */
export default function UiPreviewPage() {
  const [imei, setImei] = React.useState("35209");
  const [storage, setStorage] = React.useState("");
  const [delivery, setDelivery] = React.useState<string[]>(["courier"]);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [releaseOpen, setReleaseOpen] = React.useState(false);

  return (
    <main className="min-h-screen bg-paper px-5 py-10 sm:px-10">
      <div className="mx-auto flex max-w-4xl flex-col gap-14">
        <PageHeading
          back={{ href: "/sandbox", label: "Sandbox" }}
          eyebrow="R0 · Shared parts"
          title="Building blocks"
          description="The buttons, fields, dialogs and states every redesigned page uses."
          actions={<ButtonLink href="/seller/post-gadget" leadingIcon={<Plus />}>Sell a gadget</ButtonLink>}
        />

        <Section title="Buttons">
          <div className="flex flex-wrap items-center gap-3">
            <Button>Pay into escrow</Button>
            <Button variant="secondary">Message seller</Button>
            <Button variant="ghost">Skip for now</Button>
            <Button variant="danger" leadingIcon={<Trash2 />}>Delete listing</Button>
            <Button variant="link">Read how escrow works</Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="lg" trailingIcon={<ArrowRight />}>Continue</Button>
            <Button size="md">Medium</Button>
            <Button size="sm" variant="secondary">Small (desktop)</Button>
            <Button loading>Paying…</Button>
            <Button disabled>Disabled</Button>
          </div>
          <Button size="lg" block trailingIcon={<ArrowRight />}>Full width on phones</Button>
        </Section>

        <Section title="Fields">
          <div className="grid gap-6 sm:grid-cols-2">
            <Field label="Full name" hint="As it appears on your bank account.">
              <Input autoComplete="name" placeholder="Ada Okafor" />
            </Field>
            <Field label="IMEI" error={imei.length !== 15 ? "Enter all 15 digits. Dial *#06# to see it." : undefined}>
              <Input inputMode="numeric" value={imei} onChange={(e) => setImei(e.target.value.replace(/\D/g, "").slice(0, 15))} />
            </Field>
            <Field label="Price">
              <Input leading="₦" inputMode="numeric" placeholder="420,000" />
            </Field>
            <Field label="Storage">
              <Select placeholder="Choose storage" value={storage} onChange={(e) => setStorage(e.target.value)}>
                {["32GB", "64GB", "128GB", "256GB", "512GB", "1TB"].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </Select>
            </Field>
            <Field label="Password" labelAside={<a href="#" className="text-sm font-medium text-ink underline decoration-ink/25 underline-offset-4">Forgot password?</a>}>
              <Input type="password" autoComplete="current-password" />
            </Field>
            <Field label="Referral code" optional>
              <Input disabled placeholder="Not available" />
            </Field>
            <Field label="Anything the buyer should know" optional className="sm:col-span-2">
              <Textarea placeholder="Small scratch on the back. Battery replaced in March." />
            </Field>
          </div>
          <ChoiceGroup legend="How can buyers get it?" hint="Pick all that work for you.">
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                ["courier", "Courier", "You send it with GIG, DHL or similar."],
                ["park", "Park driver", "You hand it to an interstate driver."],
                ["meetup", "Meet in person", "At a public place in your city."],
              ].map(([value, title, description]) => (
                <Choice
                  key={value}
                  type="checkbox"
                  name="delivery"
                  value={value}
                  title={title}
                  description={description}
                  checked={delivery.includes(value)}
                  onChange={(v, on) => setDelivery((d) => (on ? [...d, v] : d.filter((x) => x !== v)))}
                />
              ))}
            </div>
          </ChoiceGroup>
        </Section>

        <Section title="Dialogs">
          <div className="flex flex-wrap gap-3">
            <Button variant="danger" onClick={() => setCancelOpen(true)}>Cancel order</Button>
            <Button onClick={() => setReleaseOpen(true)}>Release payment (fails)</Button>
          </div>
          <ConfirmDialog
            open={cancelOpen}
            onOpenChange={setCancelOpen}
            tone="danger"
            title="Cancel this order?"
            description="The buyer gets their ₦420,000 back within 24 hours, and the listing goes back on sale."
            confirmLabel="Cancel order"
            cancelLabel="Keep order"
            onConfirm={() => new Promise((r) => setTimeout(r, 900))}
          />
          <ConfirmDialog
            open={releaseOpen}
            onOpenChange={setReleaseOpen}
            title="Release ₦420,000 to the seller?"
            description="Only do this if the phone works and matches the listing. You can't undo it."
            confirmLabel="Release payment"
            onConfirm={() => new Promise((_, reject) => setTimeout(() => reject(new Error("We couldn't reach Paystack. Nothing was paid. Try again.")), 900))}
          />
        </Section>

        <Section title="Loading, error and empty">
          <ListSkeleton rows={2} />
          <CardGridSkeleton cards={3} />
          <LoadError compact title="We couldn't load your orders" onRetry={() => new Promise((r) => setTimeout(r, 900))} />
          <div className="rounded-card border border-ink-faint bg-surface">
            <LoadError onRetry={() => new Promise((r) => setTimeout(r, 900))} />
          </div>
          <EmptyState title="No orders yet" description="When you buy a gadget, it shows here with where your money is." actionLabel="Browse gadgets" actionHref="/marketplace" />
        </Section>
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-5">
      <h2 className="border-b border-ink-faint pb-3 font-mono text-caption uppercase tracking-[0.14em] text-ink/55">{title}</h2>
      {children}
    </section>
  );
}
