"use client";

import { useEffect, useState } from "react";
import { adminApi, type AdminReportDTO, type ReportCountsDTO } from "@/lib/api";
import { AdminList, type ListColumn } from "@/components/admin/list/AdminList";
import { MasterDetail } from "@/components/admin/list/MasterDetail";
import { ListNotice, ShowMore, type ListChip } from "@/components/admin/list/parts";
import { useMasterDetail } from "@/components/admin/list/useMasterDetail";
import { formatWhen, pillClass } from "@/components/admin/list/format";
import { ReportDetail } from "@/components/admin/reports/ReportDetail";
import { CATEGORY_LABELS, OUTCOME_LABELS, TARGET_LABELS } from "@/components/admin/reports/reportText";

const PAGE_SIZE = 25;

type Tab = "open" | "reviewed" | "dismissed";

const what = (r: AdminReportDTO) => (
  <>
    <span className="block text-xs text-ink/65">{TARGET_LABELS[r.targetType] ?? "Report"}</span>
    <span className="block truncate font-semibold text-ink">
      {r.targetName || "Unknown"}
      {r.targetType === "listing" && r.targetUserName && <span className="font-normal text-ink/65"> · {r.targetUserName}</span>}
    </span>
    <span className="mt-1 flex flex-wrap gap-1.5">
      {r.status === "open" && r.openReportsOnUser > 1 && <span className={pillClass("warn")}>{r.openReportsOnUser} open on this account</span>}
      {r.outcome && <span className={pillClass("good")}>{OUTCOME_LABELS[r.outcome]}</span>}
    </span>
  </>
);

const category = (r: AdminReportDTO) => CATEGORY_LABELS[r.category ?? ""] ?? "Report";

const COLUMNS: ListColumn<AdminReportDTO>[] = [
  { key: "what", header: "What", className: "max-w-60", cell: what },
  { key: "category", header: "Category", cell: category },
  { key: "reason", header: "Reason", className: "max-w-64", cell: (r) => <span className="line-clamp-2 text-ink/80">{r.reason}</span> },
  { key: "reporter", header: "Reporter", cell: (r) => r.reporterName || "A user" },
  { key: "date", header: "Date", className: "whitespace-nowrap tabular-nums text-ink/65", cell: (r) => formatWhen(r.createdAt) },
];

/**
 * Admin queue for user reports about listings and accounts: read each one,
 * then dismiss it, mark it resolved, take the listing down or suspend the
 * account. Open reports come oldest first.
 */
export function ReportsQueue() {
  const [tab, setTab] = useState<Tab>("open");
  const [reports, setReports] = useState<AdminReportDTO[] | null>(null);
  const [counts, setCounts] = useState<ReportCountsDTO | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const { selectedId, open, close, detailRef } = useMasterDetail();

  useEffect(() => {
    let active = true;
    void adminApi.listReports({ status: tab, limit: PAGE_SIZE }).then((result) => {
      if (!active) return;
      setLoading(false);
      if (!result.ok || !result.data) {
        setListError(result.error || "Could not load reports.");
        return;
      }
      setListError(null);
      setReports(result.data.items ?? []);
      setTotal(result.data.total);
      setCounts(result.data.counts);
      setPage(1);
    });
    return () => {
      active = false;
    };
  }, [tab, reload]);

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    setLoading(true);
    if (selectedId) close();
    setNotice(null);
    setTab(next);
  };

  const showMore = async () => {
    setLoading(true);
    const next = page + 1;
    const result = await adminApi.listReports({ status: tab, page: next, limit: PAGE_SIZE });
    setLoading(false);
    if (!result.ok || !result.data) {
      setListError(result.error || "Could not load more reports.");
      return;
    }
    const list = reports ?? [];
    const seen = new Set(list.map((r) => r.id));
    setReports([...list, ...(result.data.items ?? []).filter((r) => !seen.has(r.id))]);
    setTotal(result.data.total);
    setCounts(result.data.counts);
    setPage(next);
  };

  const select = (r: AdminReportDTO) => {
    setNotice(null);
    open(r.id);
  };

  const resolved = (message: string) => {
    setNotice(message);
    close();
    setLoading(true);
    setReload((n) => n + 1);
  };

  const chips: ListChip<Tab>[] = [
    { key: "open", label: "Open", count: counts?.open },
    { key: "reviewed", label: "Acted on", count: counts?.reviewed },
    { key: "dismissed", label: "Dismissed", count: counts?.dismissed },
  ];
  const selected = reports?.find((r) => r.id === selectedId) ?? null;

  const list = (
    <AdminList
      label="Reports"
      chips={chips}
      activeChip={tab}
      onChip={switchTab}
      above={notice && <ListNotice tone="ok" onDismiss={() => setNotice(null)}>{notice}</ListNotice>}
      rows={reports}
      loading={loading && reports === null}
      refreshing={loading && reports !== null}
      error={listError}
      onRetry={() => {
        setLoading(true);
        setReload((n) => n + 1);
      }}
      rowKey={(r) => r.id}
      columns={COLUMNS}
      onSelect={select}
      selectedKey={selectedId}
      rowLabel={(r) => `${TARGET_LABELS[r.targetType] ?? "Report"} ${r.targetName || "Unknown"}, ${category(r)}`}
      tableFrom="xl"
      empty={tab === "open" ? "No open reports. Nothing waiting." : "Nothing here yet."}
      footer={
        reports && reports.length < total ? (
          <ShowMore label={`Show more (${total - reports.length} left)`} loading={loading} onClick={() => void showMore()} />
        ) : null
      }
      card={(r) => (
        <>
          {what(r)}
          <span className="mt-2 block text-sm text-ink">{category(r)}</span>
          <span className="mt-1 line-clamp-2 block text-sm text-ink/80">{r.reason}</span>
          <span className="mt-2 block text-xs tabular-nums text-ink/65">
            {formatWhen(r.createdAt)} · from {r.reporterName || "a user"}
          </span>
        </>
      )}
    />
  );

  return (
    <MasterDetail
      open={Boolean(selectedId)}
      list={list}
      detailRef={detailRef}
      detailLabel="Report"
      backLabel="All reports"
      onBack={close}
      columns="lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]"
      detail={
        selected ? (
          <ReportDetail key={selected.id} report={selected} onResolved={resolved} />
        ) : (
          <p className="text-sm text-ink/65">Pick a report to read it and decide what to do.</p>
        )
      }
    />
  );
}
