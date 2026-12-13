"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { LoadError } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { FilterChips, ListSkeletonRows, RowCheckbox, SearchBox, focusRing, type ListChip } from "./parts";
import { BulkBar, type ListSelection } from "./BulkBar";

/**
 * The one list on every staff page (R20): a header, filter chips, search and
 * extra filters, then the rows as a table on wide screens and as cards on
 * phones, with one set of loading, empty, error and paging states.
 *
 * A row opens one of three ways: `rowHref` (a real link), `onSelect` (a
 * button, for a detail pane), or `renderExpanded` with `onSelect` (the row
 * opens in place, under itself). In a clickable table row the first column
 * holds the link and its hit area covers the row; give any column with its
 * own buttons or links `interactive: true` so they sit above it.
 */

export interface ListColumn<T> {
  key: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  /** Classes for the header and the cells (width, alignment, nowrap). */
  className?: string;
  align?: "left" | "right";
  /** Hide the header text (still read out). */
  hideHeader?: boolean;
  /** The cell has its own controls, which must stay clickable. */
  interactive?: boolean;
}

export interface AdminListProps<T, K extends string = string> {
  /** Names the table for screen readers, and is the heading if `title` is set. */
  label: string;
  title?: React.ReactNode;
  /** Shown next to the title. */
  total?: number;
  description?: React.ReactNode;
  /** Right of the title: LiveBadge, Refresh, Download CSV. */
  actions?: React.ReactNode;

  chips?: ListChip<K>[];
  activeChip?: K;
  onChip?: (key: K) => void;
  search?: { value: string; onChange: (value: string) => void; label: string; placeholder?: string };
  /** More filters next to the search: selects, dates. */
  filters?: React.ReactNode;
  /** Notices and boxes between the filters and the rows. */
  above?: React.ReactNode;

  /** null until the first load. */
  rows: T[] | null;
  rowKey: (row: T) => string;
  columns: ListColumn<T>[];
  /** The phone card's content. */
  card: (row: T) => React.ReactNode;
  /** A row with no href (undefined) isn't a link: its own controls are its actions. */
  rowHref?: (row: T) => string | undefined;
  onSelect?: (row: T) => void;
  /** What the row's link or button says to a screen reader, e.g. "Open Ada Obi". */
  rowLabel?: (row: T) => string;
  /** Phone cards: controls under the card, outside the row's link. */
  cardFooter?: (row: T) => React.ReactNode;
  selectedKey?: string | null;
  /** The open row's content, under the row. */
  renderExpanded?: (row: T) => React.ReactNode;
  selection?: ListSelection<T>;

  /** Loading the first time. */
  loading?: boolean;
  /** Loading again with rows on screen: they dim but stay. */
  refreshing?: boolean;
  error?: string | null;
  onRetry?: () => void | Promise<void>;
  /** What an empty list means on this page. */
  empty: React.ReactNode;
  /** "Show more (N left)" or "Load older". */
  footer?: React.ReactNode;
  /** The width the table starts at; cards below it. */
  tableFrom?: "md" | "xl";
  skeletonRows?: number;
  className?: string;
}

const BREAK = {
  md: { cards: "md:hidden", table: "hidden md:block" },
  xl: { cards: "xl:hidden", table: "hidden xl:block" },
};

export function AdminList<T, K extends string = string>(props: AdminListProps<T, K>) {
  const { label, title, total, description, actions, chips, activeChip, onChip, search, filters, above } = props;
  const { rows, rowKey, columns, card, rowHref, onSelect, rowLabel, cardFooter, selectedKey, renderExpanded, selection } = props;
  const { loading, refreshing, error, onRetry, empty, footer, tableFrom = "md", skeletonRows = 5, className } = props;
  const headingId = React.useId();
  const brk = BREAK[tableFrom];
  const clickableRow = (row: T) => Boolean(onSelect || (rowHref && rowHref(row)));

  const opener = (row: T, extra: string, children: React.ReactNode) => {
    const key = rowKey(row);
    const isOpen = selectedKey === key;
    const common = { className: cn(extra, focusRing), "aria-label": rowLabel?.(row) };
    const href = rowHref?.(row);
    if (href) {
      return (
        <Link href={href} {...common} data-row-action="">
          {children}
        </Link>
      );
    }
    return (
      <button
        type="button"
        onClick={() => onSelect?.(row)}
        {...common}
        data-row-action=""
        aria-expanded={renderExpanded ? isOpen : undefined}
        aria-current={!renderExpanded && isOpen ? "true" : undefined}
      >
        {children}
      </button>
    );
  };

  const selectedSet = selection?.selected;
  const selectable = (row: T) => !selection?.isSelectable || selection.isSelectable(row);
  const pageKeys = rows && selection ? rows.filter(selectable).map(rowKey) : [];
  const pageAllOn = pageKeys.length > 0 && pageKeys.every((k) => selectedSet?.has(k));
  const pageSomeOn = pageKeys.some((k) => selectedSet?.has(k));
  const togglePage = (on: boolean) => {
    if (!selection) return;
    const next = new Set(selection.selected);
    for (const k of pageKeys) {
      if (on) next.add(k);
      else next.delete(k);
    }
    selection.onChange(next);
  };
  const toggleOne = (key: string, on: boolean) => {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (on) next.add(key);
    else next.delete(key);
    selection.onChange(next);
  };
  const colCount = columns.length + (selection ? 1 : 0);

  let body: React.ReactNode;
  if (rows === null && error) {
    body = <LoadError compact title={error} description="Check your connection and try again." onRetry={onRetry} />;
  } else if (rows === null || (loading && rows.length === 0)) {
    body = <ListSkeletonRows rows={skeletonRows} columns={Math.min(colCount, 5)} cardClass={brk.cards} tableClass={brk.table} />;
  } else if (rows.length === 0) {
    body = <p className="rounded-card border border-ink-faint bg-surface px-4 py-10 text-center text-sm text-ink/65">{empty}</p>;
  } else {
    body = (
      <>
        {/* Phones: one card per row. */}
        <ul className={cn("space-y-3", brk.cards)} aria-label={label}>
          {rows.map((row) => {
            const key = rowKey(row);
            const isOpen = selectedKey === key;
            const Chevron = renderExpanded ? ChevronDown : ChevronRight;
            const content = (
              <span className="flex items-start gap-3">
                <span className="block min-w-0 flex-1">{card(row)}</span>
                {clickableRow(row) && (
                  <Chevron
                    className={cn("mt-0.5 size-5 shrink-0 text-ink/65 transition-transform motion-reduce:transition-none", renderExpanded && isOpen && "rotate-180")}
                    aria-hidden="true"
                  />
                )}
              </span>
            );
            return (
              <li
                key={key}
                className={cn("flex rounded-card border bg-surface", isOpen ? "border-ink" : "border-ink-faint")}
              >
                {selection && (
                  <div className="pl-4 pt-4">
                    <RowCheckbox
                      checked={selectedSet?.has(key) ?? false}
                      disabled={!selectable(row)}
                      onChange={(on) => toggleOne(key, on)}
                      label={`Select ${rowLabel?.(row) ?? key}`}
                    />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  {clickableRow(row)
                    ? opener(row, "block w-full cursor-pointer rounded-card p-4 text-left", content)
                    : <div className="p-4">{content}</div>}
                  {cardFooter?.(row)}
                  {renderExpanded && isOpen && <div className="border-t border-ink-faint px-4 pb-4 pt-3">{renderExpanded(row)}</div>}
                </div>
              </li>
            );
          })}
        </ul>

        {/* Wider screens: the table. */}
        <div className={cn("overflow-hidden rounded-card border border-ink-faint bg-surface", brk.table)}>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">{label}</caption>
              <thead>
                <tr className="border-b border-ink-faint bg-paper text-ink/65">
                  {selection && (
                    <th scope="col" className="w-12 py-2 pl-4 pr-0">
                      <RowCheckbox
                        checked={pageAllOn}
                        indeterminate={!pageAllOn && pageSomeOn}
                        disabled={pageKeys.length === 0}
                        onChange={togglePage}
                        label="Select every row shown"
                      />
                    </th>
                  )}
                  {columns.map((col) => (
                    <th key={col.key} scope="col" className={cn("px-4 py-3 font-medium", col.align === "right" && "text-right", col.className)}>
                      {col.hideHeader ? <span className="sr-only">{col.header}</span> : col.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-faint">
                {rows.map((row) => {
                  const key = rowKey(row);
                  const isOpen = selectedKey === key;
                  return (
                    <React.Fragment key={key}>
                      <tr
                        className={cn(
                          "align-top transition-colors motion-reduce:transition-none",
                          clickableRow(row) && "relative cursor-pointer hover:bg-paper",
                          isOpen && "bg-surface-muted shadow-[inset_3px_0_0_var(--color-ink)] hover:bg-surface-muted"
                        )}
                      >
                        {selection && (
                          <td className="w-12 py-2 pl-4 pr-0">
                            <RowCheckbox
                              checked={selectedSet?.has(key) ?? false}
                              disabled={!selectable(row)}
                              onChange={(on) => toggleOne(key, on)}
                              label={`Select ${rowLabel?.(row) ?? key}`}
                            />
                          </td>
                        )}
                        {columns.map((col, i) => {
                          const Cell = i === 0 ? "th" : "td";
                          const content = col.cell(row);
                          return (
                            <Cell
                              key={col.key}
                              scope={i === 0 ? "row" : undefined}
                              className={cn("px-4 py-3.5 text-left font-normal text-ink", col.align === "right" && "text-right", col.className)}
                            >
                              {i === 0 && clickableRow(row)
                                ? opener(row, "block rounded-ui text-left after:absolute after:inset-0 after:content-['']", content)
                                : col.interactive
                                  ? <div className="relative z-10">{content}</div>
                                  : content}
                            </Cell>
                          );
                        })}
                      </tr>
                      {renderExpanded && isOpen && (
                        <tr className="bg-paper">
                          <td colSpan={colCount} className="px-4 py-4">
                            {renderExpanded(row)}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </>
    );
  }

  return (
    <section aria-labelledby={title ? headingId : undefined} aria-label={title ? undefined : label} className={cn("space-y-4", className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          {title && (
            <div className="min-w-0">
              <h2 id={headingId} className="font-primary text-lg font-semibold tracking-[-0.02em] text-ink">
                {title}
                {total !== undefined && <span className="ml-2 font-secondary text-base font-normal tabular-nums text-ink/65">{total}</span>}
              </h2>
              {description && <p className="mt-0.5 max-w-2xl text-sm text-ink/65">{description}</p>}
            </div>
          )}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}

      {chips && activeChip !== undefined && onChip && <FilterChips chips={chips} active={activeChip} onChange={onChip} />}

      {(search || filters) && (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          {search && <SearchBox {...search} className="sm:min-w-64" />}
          {filters}
        </div>
      )}

      {above}

      {rows !== null && error && <LoadError compact title={error} description="Check your connection and try again." onRetry={onRetry} />}

      <div aria-busy={refreshing || undefined} className={cn("transition-opacity duration-200 motion-reduce:transition-none", refreshing && rows && rows.length > 0 && "opacity-60")}>
        {body}
      </div>

      {rows !== null && rows.length > 0 && footer}

      {selection && <BulkBar selection={selection} />}
    </section>
  );
}
