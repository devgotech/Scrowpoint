"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useFieldControl } from "@/components/ui/field";
import type { Bank } from "./useBanks";

/**
 * Other names people search for a bank by, keyed by its Paystack code. Banks
 * whose code we don't know are matched by name instead (ALIASES_BY_NAME).
 */
const ALIASES_BY_CODE = new Map<string, string[]>(Object.entries({
  "058": ["GTB", "GTBank", "GT Bank", "Guaranty Trust"],
  "033": ["UBA", "United Bank for Africa"],
  "214": ["FCMB", "First City Monument Bank"],
  "221": ["Stanbic IBTC", "Stanbic", "IBTC"],
  "011": ["FirstBank", "First Bank", "FBN"],
  "044": ["Access"],
  "057": ["Zenith"],
  "035": ["Wema", "ALAT"],
  "232": ["Sterling"],
  "070": ["Fidelity"],
  "050": ["Ecobank"],
  "999992": ["OPay", "Paycom"],
  "999991": ["PalmPay"],
  "50211": ["Kuda"],
  "090267": ["Kuda"],
  "50515": ["Moniepoint"],
}));
/** Aliases for a code; codes come from the network, so they are only ever Map keys. */
const aliasesForCode = (code: string) => ALIASES_BY_CODE.get(code) ?? [];

const ALIASES_BY_NAME: { match: RegExp; aliases: string[] }[] = [
  { match: /guaranty trust/i, aliases: aliasesForCode("058") },
  { match: /united bank for africa/i, aliases: aliasesForCode("033") },
  { match: /first city monument/i, aliases: aliasesForCode("214") },
  { match: /stanbic/i, aliases: aliasesForCode("221") },
  { match: /^first bank/i, aliases: aliasesForCode("011") },
  { match: /opay|paycom/i, aliases: aliasesForCode("999992") },
  { match: /palm\s?pay/i, aliases: aliasesForCode("999991") },
  { match: /kuda/i, aliases: ["Kuda"] },
  { match: /moniepoint/i, aliases: ["Moniepoint"] },
];

/**
 * The banks most sellers use, most used first. Found by code, or by name when
 * the server's list uses a different code. Missing ones are skipped.
 */
const POPULAR: { codes: string[]; name: RegExp }[] = [
  { codes: ["999992"], name: /^(?:opay|.*paycom)/i },
  { codes: ["50515"], name: /moniepoint/i },
  { codes: ["999991"], name: /palm\s?pay/i },
  { codes: ["058"], name: /guaranty trust/i },
  { codes: ["044"], name: /^access bank$/i },
  { codes: ["057"], name: /^zenith/i },
  { codes: ["011"], name: /^first bank/i },
  { codes: ["033"], name: /united bank for africa/i },
  { codes: ["50211", "090267"], name: /kuda/i },
  { codes: ["050"], name: /^ecobank/i },
  { codes: ["070"], name: /^fidelity/i },
  { codes: ["214"], name: /first city monument/i },
  { codes: ["232"], name: /^sterling/i },
  { codes: ["035"], name: /^wema/i },
];

/** Lower case, no accents, words split on anything that isn't a letter or digit. */
const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Every name a bank goes by, normalized: its name, short name and aliases. */
function searchTerms(bank: Bank): string[] {
  const aliases = [
    ...aliasesForCode(bank.code),
    ...ALIASES_BY_NAME.filter((a) => a.match.test(bank.name)).flatMap((a) => a.aliases),
  ];
  return [bank.name, bank.short ?? "", ...aliases].map(normalize).filter(Boolean);
}

/**
 * True when the query starts any word of any of the bank's names ("pal" →
 * PalmPay, "first" → First Bank and First City Monument Bank). Spaces don't
 * matter either way ("gt bank" and "gtbank" both find GTBank).
 */
export function bankMatches(bank: Bank, query: string): boolean {
  const q = normalize(query);
  if (!q) return true;
  const compactQuery = q.replace(/ /g, "");
  return searchTerms(bank).some(
    (term) => term.startsWith(q) || term.includes(` ${q}`) || term.replace(/ /g, "").startsWith(compactQuery),
  );
}

type BankGroup = { label: string; items: Bank[] };

/** "Popular banks" in the order people use them, then "Other banks" A to Z (no bank twice). */
function groupBanks(banks: Bank[]): BankGroup[] {
  const popular: Bank[] = [];
  for (const p of POPULAR) {
    const bank =
      banks.find((b) => p.codes.includes(b.code)) ?? banks.find((b) => p.name.test(b.name));
    if (bank && !popular.includes(bank)) popular.push(bank);
  }
  const rest = banks
    .filter((b) => !popular.includes(b))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  return [
    { label: "Popular banks", items: popular },
    { label: "Other banks", items: rest },
  ].filter((g) => g.items.length > 0);
}

/**
 * Search for a bank by name, short name or a name people use for it (GTB,
 * UBA, FCMB). The value is the bank's code. Put it inside a <Field>, which
 * labels it. A "Can't find your bank?" link to support sits under it.
 *
 * Built on Base UI's combobox (WAI-ARIA combobox with a listbox): arrows move,
 * Enter picks, Escape closes, Tab leaves. Editing the text after a pick clears
 * the pick, so a half-typed name never stands for a bank.
 */
export function BankPicker({
  banks,
  value,
  onChange,
  placeholder = "Search for your bank",
}: {
  banks: Bank[];
  /** The chosen bank's code, or "". */
  value: string;
  onChange: (code: string) => void;
  placeholder?: string;
}) {
  const field = useFieldControl({});
  const groups = useMemo(() => groupBanks(banks), [banks]);
  const selected = useMemo(() => banks.find((b) => b.code === value) ?? null, [banks, value]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(false);

  // What the list is filtered by: nothing while the input just shows the picked bank.
  const search = selected && query === selected.name ? "" : query.trim();
  const count = useMemo(() => banks.filter((b) => bankMatches(b, search)).length, [banks, search]);

  return (
    <Combobox.Root<Bank>
      items={groups}
      value={selected}
      onValueChange={(bank) => onChange(bank?.code ?? "")}
      inputValue={query}
      onInputValueChange={(next, details) => {
        setQuery(next);
        // Typing over a picked bank's name un-picks it. The input is controlled,
        // so the typed text stays while the pick clears.
        if (details.reason === "input-change" && selected && next !== selected.name) onChange("");
      }}
      onOpenChange={setOpen}
      onItemHighlighted={(bank) => setHighlighted(Boolean(bank))}
      isItemEqualToValue={(a, b) => a.code === b.code}
      itemToStringLabel={(bank) => bank.name}
      filter={(bank, q) => bankMatches(bank, q)}
      autoHighlight
    >
      <Combobox.InputGroup className="relative">
        <Combobox.Input
          id={field.id}
          aria-describedby={field["aria-describedby"]}
          aria-invalid={field["aria-invalid"]}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          onKeyDown={(event) => {
            // With the list open and nothing highlighted, Enter has nothing to
            // pick: keep it from submitting the form.
            if (event.key === "Enter" && open && !highlighted) event.preventDefault();
          }}
          className={cn(
            "h-12 w-full rounded-ui border bg-surface pl-4 pr-24 font-secondary text-base text-ink transition-colors duration-200 ease-out motion-reduce:transition-none placeholder:text-ink/60 focus-visible:border-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink sm:pr-20",
            field["aria-invalid"]
              ? "border-state-error-strong focus-visible:border-state-error-strong focus-visible:ring-state-error-strong"
              : "border-ink/50 hover:border-ink/75",
          )}
        />
        <div className="absolute inset-y-0 right-0.5 flex items-center sm:right-1">
          {(selected || query) && (
            <Combobox.Clear
              aria-label="Clear the bank"
              className="flex size-11 items-center justify-center rounded-ui text-ink-medium hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink sm:size-10"
            >
              <X className="size-4" aria-hidden="true" />
            </Combobox.Clear>
          )}
          <Combobox.Trigger
            aria-label="Show banks"
            className="flex size-11 items-center justify-center rounded-ui text-ink/60 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink sm:size-10"
          >
            <ChevronDown className="size-4" aria-hidden="true" />
          </Combobox.Trigger>
        </div>
      </Combobox.InputGroup>
      <p className="mt-1 font-secondary text-sm text-ink-medium">
        Can&apos;t find your bank?{" "}
        <Link
          href="/support"
          className="inline-flex min-h-11 items-center rounded-ui font-medium text-ink underline decoration-ink/30 underline-offset-4 hover:decoration-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink sm:min-h-0"
        >
          Contact us
        </Link>
      </p>

      <Combobox.Portal>
        <Combobox.Positioner className="isolate z-50 outline-none" sideOffset={4} collisionPadding={8}>
          <Combobox.Popup className="w-(--anchor-width) max-w-(--available-width) origin-(--transform-origin) overflow-hidden rounded-ui border border-ink/20 bg-surface font-secondary text-ink shadow-soft-lg transition-[scale,opacity] duration-150 ease-out motion-reduce:transition-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0">
            <Combobox.Status className="sr-only">
              {count > 0 ? (count === 1 ? "1 bank" : `${count} banks`) : null}
            </Combobox.Status>
            <Combobox.Empty>
              {search ? (
                <p className="px-4 py-3 text-sm text-ink-medium">
                  No bank matches &ldquo;{search}&rdquo;. Check the spelling, or{" "}
                  <Link href="/support" className="font-medium text-ink underline underline-offset-2">
                    contact us
                  </Link>{" "}
                  if your bank is missing.
                </p>
              ) : null}
            </Combobox.Empty>
            <Combobox.List
              aria-label="Banks"
              className="max-h-[min(15rem,var(--available-height))] overflow-y-auto overscroll-contain py-1 scroll-py-1 outline-none empty:py-0 sm:max-h-[min(20rem,var(--available-height))]"
            >
              {(group: BankGroup) => (
                <Combobox.Group key={group.label} items={group.items} className="pb-1 last:pb-0">
                  <Combobox.GroupLabel className="px-4 pb-1 pt-2 text-xs font-medium text-ink-medium select-none">
                    {group.label}
                  </Combobox.GroupLabel>
                  <Combobox.Collection>
                    {(bank: Bank) => (
                      <Combobox.Item
                        key={bank.code}
                        value={bank}
                        className="flex min-h-11 cursor-default items-center gap-2 px-4 py-2 text-base outline-none select-none data-highlighted:bg-surface-muted sm:min-h-10"
                      >
                        <span className="min-w-0 flex-1">{bank.name}</span>
                        <Combobox.ItemIndicator className="shrink-0 text-ink">
                          <Check className="size-4" aria-hidden="true" />
                        </Combobox.ItemIndicator>
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
