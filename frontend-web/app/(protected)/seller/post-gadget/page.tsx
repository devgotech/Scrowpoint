"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, MessageCircle, ShieldCheck } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { MinimalistAuthFooter } from "@/components/footers";
import { Button, ButtonLink } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useVerifyIdentityHref } from "@/lib/verifyLink";
import { usePostGadget, formatKoboToNgn, type PostGadgetForm, type PostGadgetPageProps } from "@/components/seller/post/usePostGadget";
import { StepsBar } from "@/components/seller/post/StepsBar";
import { ListingPreview } from "@/components/seller/post/ListingPreview";
import { DetailsStep } from "@/components/seller/post/DetailsStep";
import { ConditionStep } from "@/components/seller/post/ConditionStep";
import { PhotosStep } from "@/components/seller/post/PhotosStep";
import { PriceDeliveryStep } from "@/components/seller/post/PriceDeliveryStep";

/**
 * Sell a gadget: a four-step form (details, condition, photos, price and
 * delivery) that saves into the seller's draft and publishes it.
 *
 * The questions follow the category: a laptop is asked for its serial
 * number and Apple ID or Microsoft account, a console for its account, a
 * phone for its IMEI and iCloud or Google. Nothing about the condition is
 * pre-filled, so a listing only says what the seller chose to say.
 * The state, draft saving, uploads and publishing live in usePostGadget;
 * each step is its own component (components/seller/post).
 */

export type { PostGadgetPageProps };

/**
 * Phones and tablets: the action bar is fixed to the bottom of the screen (the
 * app's tab bar is hidden on this page), so focused fields scroll clear of it.
 */
const SCROLL_PADDING_CSS = `
@media (max-width: 1023.98px) { html { scroll-padding-bottom: calc(5.5rem + env(safe-area-inset-bottom)); } }
`;

export default function PostGadgetPage({ onSuccess, onNavigateDashboard }: PostGadgetPageProps) {
  const form = usePostGadget({ onSuccess });
  const verifyHref = useVerifyIdentityHref();
  const [previewOpen, setPreviewOpen] = useState(false);
  const {
    currentStep,
    cat,
    stepHeadingRef,
    publishError,
    publishErrorRef,
    goToPublishProblem,
    cancelOpen,
    setCancelOpen,
    discarding,
    discardError,
    discardListing,
    publishedListingId,
    title,
    askingPriceKobo,
    photos,
  } = form;

  const heading =
    currentStep === 1
      ? "What are you selling?"
      : currentStep === 2
      ? `What condition is the ${cat.noun} in?`
      : currentStep === 3
      ? `Photos of your ${cat.noun}`
      : "Price and delivery";

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <style>{SCROLL_PADDING_CSS}</style>
      <Navbar />

      <main className="w-full flex-1 pb-10 lg:pb-20">
        <div className="mx-auto max-w-6xl px-4 pt-6 sm:px-8 sm:pt-10">
          <div className="flex items-center justify-between gap-3">
          <Link
            href="/seller/dashboard"
            onClick={onNavigateDashboard}
            className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-ui px-2 text-sm text-ink-medium hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Selling
          </Link>
          {/* The chat bubble is hidden here so the bottom of the screen holds only Back and Continue. */}
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event("sp_open_live_chat"))}
            className="-mr-2 inline-flex min-h-11 items-center gap-1.5 rounded-ui px-2 text-sm font-medium text-ink-medium hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            <MessageCircle className="size-4" aria-hidden="true" />
            Need help?
          </button>
        </div>
          <h1 className="mt-2 font-primary text-3xl font-semibold leading-[1.1] tracking-[-0.035em] sm:text-4xl">
            Sell a gadget
          </h1>
          <p className="mt-2 max-w-2xl text-base leading-relaxed text-ink-medium">
            Describe it, add photos of the real thing and set your price. The buyer pays into escrow before you send
            it, and you&apos;re paid once they&apos;ve checked it.
          </p>

          <StepsBar form={form} onPreview={() => setPreviewOpen(true)} />

          <div className="mt-6 grid grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="space-y-6 lg:col-span-8">
              <section
                aria-labelledby="step-heading"
                className="space-y-8 rounded-card border border-ink/15 bg-surface p-5 shadow-soft-sm sm:p-8"
              >
                <h2
                  id="step-heading"
                  ref={stepHeadingRef}
                  tabIndex={-1}
                  className="font-primary text-2xl font-semibold tracking-[-0.03em] focus:outline-none"
                >
                  {heading}
                </h2>

                {currentStep === 1 && <DetailsStep form={form} />}
                {currentStep === 2 && <ConditionStep form={form} />}
                {currentStep === 3 && <PhotosStep form={form} />}
                {currentStep === 4 && <PriceDeliveryStep form={form} />}
              </section>

              {publishError && (
                <div
                  ref={publishErrorRef}
                  tabIndex={-1}
                  role="alert"
                  className="flex flex-col justify-between gap-3 rounded-card border border-state-error-strong/30 bg-state-error-strong/5 p-4 text-sm text-state-error-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-state-error-strong sm:flex-row sm:items-center"
                >
                  <span className="flex items-start gap-1.5">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    {publishError.message}
                  </span>
                  {publishError.target && (
                    <Button variant="secondary" onClick={goToPublishProblem} className="shrink-0">
                      {publishError.target.step === currentStep ? "Go to it" : "Go to that step"}
                    </Button>
                  )}
                  {publishError.needsKyc && (
                    <Link
                      href={verifyHref}
                      className="inline-flex min-h-11 shrink-0 items-center font-semibold underline underline-offset-4 hover:text-ink"
                    >
                      Verify your identity
                    </Link>
                  )}
                </div>
              )}

              {/* Desktop: back and next under the form. */}
              <div className="hidden items-center justify-between gap-3 lg:flex">
                <StepActions form={form} />
              </div>

              {/* Phones and tablets: back, preview and next stay in reach, above the app's tab bar. */}
              <div
                className={cn(
                  "fixed inset-x-0 bottom-0 z-30 border-t border-ink/15 bg-surface/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md sm:px-8 lg:hidden",
                )}
              >
                <div className="mx-auto flex max-w-2xl items-center gap-2">
                  <StepActions form={form} compact />
                </div>
              </div>
            </div>

            {/* Desktop: the preview stays beside the form. */}
            <aside aria-labelledby="preview-heading" className="hidden lg:sticky lg:top-24 lg:col-span-4 lg:block">
              <h2 id="preview-heading" className="mb-3 text-sm font-medium text-ink-medium">
                How buyers will see it
              </h2>
              <ListingPreview form={form} />
            </aside>
          </div>
        </div>
      </main>

      {/* Phones and tablets: the preview in a sheet. */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent>
          <DialogTitle>How buyers will see it</DialogTitle>
          <DialogDescription className="text-sm">This is your listing&apos;s card on the marketplace.</DialogDescription>
          <div>
            <ListingPreview form={form} />
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={cancelOpen} onOpenChange={(open) => !discarding && setCancelOpen(open)}>
        <DialogContent>
          <DialogTitle>Discard this listing?</DialogTitle>
          <DialogDescription>
            Its details and photos will be deleted. Or save it for later: Your listings will remind you to finish it.
          </DialogDescription>
          {discardError && (
            <p role="alert" className="mt-4 rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
              {discardError}
            </p>
          )}
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <ButtonLink href="/seller/listings" variant="secondary">
              Save for later
            </ButtonLink>
            <Button variant="danger" onClick={() => void discardListing()} loading={discarding}>
              Discard listing
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Published */}
      <Dialog open={Boolean(publishedListingId)} onOpenChange={() => {}}>
        <DialogContent showCloseButton={false} className="text-center">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-trust-strong/10" aria-hidden="true">
            <CheckCircle2 className="size-6 text-trust-strong" />
          </div>
          <div className="space-y-2">
            <DialogTitle className="font-primary text-2xl font-semibold tracking-[-0.03em]">Your {cat.noun} is for sale</DialogTitle>
            <DialogDescription className="text-sm text-ink-medium">
              {title} is now on the marketplace. We&apos;ll email you when someone pays for it.
            </DialogDescription>
          </div>
          <dl className="space-y-2 rounded-card bg-paper p-4 text-left text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-ink-medium">Your price</dt>
              <dd className="font-semibold tabular-nums">{formatKoboToNgn(askingPriceKobo)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-medium">Photos</dt>
              <dd className="font-semibold">{photos.length}</dd>
            </div>
          </dl>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ButtonLink href={publishedListingId ? `/gadget/${publishedListingId}` : "/seller/dashboard"} variant="secondary">
              See the listing
            </ButtonLink>
            <ButtonLink href="/seller/dashboard">Go to Selling</ButtonLink>
          </div>
        </DialogContent>
      </Dialog>

      <MinimalistAuthFooter />
      {/* Room for the fixed bar, so it never covers the end of the page. */}
      <div aria-hidden="true" className="h-[calc(4.5rem+env(safe-area-inset-bottom))] shrink-0 lg:hidden" />
    </div>
  );
}

/** The next button while photos are taken one at a time. */
function PhotoNext({ form, className }: { form: PostGadgetForm; className?: string }) {
  const { photoView, privateSlot, slotFilled, numberDraft, saveNumber, confirmNumber, nextPhoto } = form;
  if (photoView === "review") return null;
  if (!slotFilled(photoView)) {
    return (
      <Button key="later" variant="ghost" onClick={nextPhoto} className={className}>
        Do this later
      </Button>
    );
  }
  if (photoView === privateSlot) {
    return numberDraft !== null ? (
      <Button key="save" onClick={saveNumber} className={className}>
        Save number
      </Button>
    ) : (
      <Button key="match" onClick={confirmNumber} className={className}>
        Yes, they match
      </Button>
    );
  }
  return (
    <Button key="next" onClick={nextPhoto} trailingIcon={<ArrowRight aria-hidden="true" />} className={className}>
      Next
    </Button>
  );
}

/**
 * Back (or Cancel on the first step) and Continue (or Publish on the last).
 * `compact` is the phone bar: shorter labels.
 */
function StepActions({ form, compact }: { form: PostGadgetForm; compact?: boolean }) {
  const { currentStep, goToStep, goForward, isAdvancing, cancel, handlePublish, isSubmitting } = form;

  const guiding = currentStep === 3 && form.draftLoaded && form.photoView !== "review";

  const back =
    currentStep > 1 ? (
      <Button
        variant="secondary"
        onClick={() => (guiding ? form.previousPhoto() : goToStep(currentStep - 1))}
        leadingIcon={compact ? undefined : <ArrowLeft aria-hidden="true" />}
        className={compact ? "px-4" : undefined}
      >
        Back
      </Button>
    ) : (
      <Button variant="ghost" onClick={cancel} className={compact ? "px-3" : undefined}>
        Cancel
      </Button>
    );

  const next = guiding ? (
    <PhotoNext form={form} className={compact ? "flex-1 px-4" : undefined} />
  ) : currentStep < 4 ? (
      <Button
        onClick={() => void goForward(currentStep + 1)}
        loading={isAdvancing}
        trailingIcon={<ArrowRight aria-hidden="true" />}
        className={compact ? "flex-1 px-4" : undefined}
      >
        Continue
      </Button>
    ) : (
      <Button
        onClick={() => void handlePublish()}
        loading={isSubmitting}
        disabled={isSubmitting}
        leadingIcon={isSubmitting ? undefined : <ShieldCheck aria-hidden="true" />}
        className={compact ? "flex-1 px-4" : undefined}
      >
        {isSubmitting ? "Publishing" : compact ? "Publish" : "Publish listing"}
      </Button>
    );

  if (!compact) {
    return (
      <>
        {back}
        {next}
      </>
    );
  }

  return (
    <>
      {back}
      {next}
    </>
  );
}
