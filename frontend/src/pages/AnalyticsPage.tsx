import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CopyCheck,
  DollarSign,
  Download,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { fetchInvoices, getApprovedCsvExportUrl, getApprovedJsonExportUrl } from "@/lib/api";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import type { Invoice, InvoiceStatus } from "@/types/invoice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";

const STATUS_BAR_COLOR: Record<InvoiceStatus, string> = {
  approved: "bg-emerald-500",
  pending_review: "bg-blue-500",
  needs_review: "bg-amber-500",
  rejected: "bg-rose-500",
  processing: "bg-slate-400",
  failed: "bg-rose-700",
};

const STATUS_LABEL: Record<InvoiceStatus, string> = {
  approved: "Approved",
  pending_review: "Pending review",
  needs_review: "Needs review",
  rejected: "Rejected",
  processing: "Processing",
  failed: "Failed",
};

function sumByCurrency(invoices: Invoice[]): string {
  const map: Record<string, number> = {};
  for (const inv of invoices) {
    if (inv.data.total !== null && inv.data.total !== undefined && inv.data.total !== "") {
      const n = Number(inv.data.total);
      if (!Number.isNaN(n)) {
        const cur = (inv.data.currency || "UNKNOWN").toUpperCase();
        map[cur] = (map[cur] || 0) + n;
      }
    }
  }
  const entries = Object.entries(map);
  if (entries.length === 0) return "$0.00";
  return entries.map(([cur, sum]) => formatCurrency(sum, cur)).join(" + ");
}

export function AnalyticsPage() {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tableQuery, setTableQuery] = useState("");
  const [tableStatus, setTableStatus] = useState<"all" | InvoiceStatus>("all");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchInvoices({ limit: 200 });
      setInvoices(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const analytics = useMemo(() => {
    const total = invoices.length;
    const approved = invoices.filter((i) => i.status === "approved");
    const pending = invoices.filter(
      (i) => i.status === "pending_review" || i.status === "needs_review"
    );
    const duplicates = invoices.filter((i) => i.duplicate_suspected);
    const cleanExtractions = invoices.filter(
      (i) => i.status !== "failed" && i.warnings.length === 0
    );

    const approvalRate = total > 0 ? Math.round((approved.length / total) * 100) : 0;
    const cleanRate = total > 0 ? Math.round((cleanExtractions.length / total) * 100) : 0;

    const statusOrder: InvoiceStatus[] = [
      "approved",
      "pending_review",
      "needs_review",
      "rejected",
      "failed",
    ];
    const statusCounts = statusOrder.map((st) => {
      const count = invoices.filter((i) => i.status === st).length;
      const pct = total > 0 ? Math.round((count / total) * 100) : 0;
      return { status: st, count, pct };
    });

    const vendorMap: Record<
      string,
      { vendor: string; count: number; total: number; currency: string }
    > = {};
    for (const inv of invoices) {
      const name = inv.data.vendor?.trim() || "Unidentified vendor";
      const amt = Number(inv.data.total ?? 0);
      const safeAmt = Number.isNaN(amt) ? 0 : amt;
      const cur = (inv.data.currency || "UNKNOWN").toUpperCase();
      const key = JSON.stringify([name, cur]);
      if (!vendorMap[key]) {
        vendorMap[key] = { vendor: name, count: 0, total: 0, currency: cur };
      }
      vendorMap[key].count += 1;
      vendorMap[key].total += safeAmt;
    }
    const topVendors = Object.values(vendorMap)
      .sort((a, b) => b.total - a.total || b.count - a.count)
      .slice(0, 6);
    const maxVendorSpend = Math.max(...topVendors.map((v) => v.total), 1);

    const warningMap: Record<string, number> = {};
    for (const inv of invoices) {
      for (const w of inv.warnings) {
        warningMap[w.code] = (warningMap[w.code] || 0) + 1;
      }
    }
    const topWarnings = Object.entries(warningMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);

    const allActions = invoices
      .flatMap((inv) =>
        inv.review_history.map((h) => ({
          invoiceId: inv.id,
          vendor: inv.data.vendor || inv.filename,
          status: inv.status,
          ...h,
        }))
      )
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    return {
      total,
      approvedSpend: sumByCurrency(approved),
      pendingSpend: sumByCurrency(pending),
      duplicateSavings: sumByCurrency(duplicates),
      duplicatesCount: duplicates.length,
      approvalRate,
      cleanRate,
      statusCounts,
      topVendors,
      maxVendorSpend,
      topWarnings,
      allActions,
    };
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (tableStatus !== "all" && inv.status !== tableStatus) return false;
      if (!q) return true;
      const vendor = (inv.data.vendor || "").toLowerCase();
      const invNum = (inv.data.invoice_number || "").toLowerCase();
      const file = inv.filename.toLowerCase();
      return vendor.includes(q) || invNum.includes(q) || file.includes(q);
    });
  }, [invoices, tableQuery, tableStatus]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0f2942]">
            Invoice Analytics & Insights
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Spend breakdown, duplicate savings, validation trends, and full audit history.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadData} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Refresh
          </Button>
          <a
            href={getApprovedJsonExportUrl()}
            download="approved_invoices.json"
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-[#0f2942] hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export JSON
          </a>
          <a
            href={getApprovedCsvExportUrl()}
            download="approved_invoices.csv"
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#0f2942] px-3 text-xs font-medium text-white hover:bg-[#163a5c]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export CSV
          </a>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {error}
        </div>
      )}

      {/* Top KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
              <span>Approved Spend</span>
              <DollarSign className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            </div>
            <p className="mt-2 truncate text-2xl font-semibold text-emerald-700" title={analytics.approvedSpend}>
              {analytics.approvedSpend}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {analytics.approvalRate}% of {analytics.total} invoices approved
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
              <span>Pending Exposure</span>
              <TrendingUp className="h-4 w-4 text-blue-600" aria-hidden="true" />
            </div>
            <p className="mt-2 truncate text-2xl font-semibold text-[#0f2942]" title={analytics.pendingSpend}>
              {analytics.pendingSpend}
            </p>
            <p className="mt-1 text-xs text-slate-400">Awaiting clerk sign-off</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
              <span>Duplicates Blocked</span>
              <CopyCheck className="h-4 w-4 text-rose-600" aria-hidden="true" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-rose-700">
              {analytics.duplicatesCount}
            </p>
            <p className="mt-1 truncate text-xs text-slate-400" title={analytics.duplicateSavings}>
              Potential double-pay: {analytics.duplicateSavings}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
              <span>Clean Extraction Rate</span>
              <CheckCircle2 className="h-4 w-4 text-teal-600" aria-hidden="true" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-teal-700">
              {analytics.cleanRate}%
            </p>
            <p className="mt-1 text-xs text-slate-400">Zero validation warnings</p>
          </CardContent>
        </Card>
      </div>

      {/* Middle Charts Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Status Distribution */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <BarChart3 className="h-4 w-4 text-teal-600" aria-hidden="true" />
              Status Breakdown
            </CardTitle>
            <CardDescription>Distribution across review and approval states</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {analytics.total === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">No invoices recorded yet.</p>
            ) : (
              <>
                {/* Combined Stacked Overview Bar */}
                <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                  {analytics.statusCounts.map(({ status, pct }) =>
                    pct > 0 ? (
                      <div
                        key={`stack-${status}`}
                        className={`${STATUS_BAR_COLOR[status]} transition-all duration-300`}
                        style={{ width: `${pct}%` }}
                        title={`${STATUS_LABEL[status]}: ${pct}%`}
                      />
                    ) : null
                  )}
                </div>

                <div className="space-y-3 pt-1">
                  {analytics.statusCounts.map(({ status, count, pct }) => (
                    <div key={status} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700">{STATUS_LABEL[status]}</span>
                        <span className="text-slate-500">
                          {count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${STATUS_BAR_COLOR[status]}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Top Vendors by Spend */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Building2 className="h-4 w-4 text-[#0f2942]" aria-hidden="true" />
              Top Suppliers by Spend
            </CardTitle>
            <CardDescription>Highest-value vendors across processed invoices</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {analytics.topVendors.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">No supplier data yet.</p>
            ) : (
              analytics.topVendors.map((v) => {
                const widthPct = Math.max(4, Math.round((v.total / analytics.maxVendorSpend) * 100));
                return (
                  <div key={v.vendor} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-slate-800">{v.vendor}</span>
                      <span className="shrink-0 font-medium text-[#0f2942]">
                        {formatCurrency(v.total, v.currency)}{" "}
                        <span className="font-normal text-slate-400">({v.count})</span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#0f2942] to-teal-500 transition-all duration-300"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      {/* Warnings & Full Audit History */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden="true" />
              Top Validation Warnings
            </CardTitle>
            <CardDescription>Most frequent data or calculation issues flagged</CardDescription>
          </CardHeader>
          <CardContent>
            {analytics.topWarnings.length === 0 ? (
              <div className="flex items-center gap-2 py-6 text-sm text-slate-500">
                <AlertTriangle className="h-4 w-4 text-slate-400" aria-hidden="true" />
                No validation warnings recorded.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {analytics.topWarnings.map(([code, count]) => (
                  <li key={code} className="flex items-center justify-between py-2.5 text-xs">
                    <span className="font-mono font-medium text-slate-700">{code}</span>
                    <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800">
                      {count} occurrence{count > 1 ? "s" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">
              Complete Clerk Review History ({analytics.allActions.length})
            </CardTitle>
            <CardDescription>Every audit-trail decision across all invoices</CardDescription>
          </CardHeader>
          <CardContent className="max-h-[420px] overflow-y-auto">
            {analytics.allActions.length === 0 ? (
              <p className="py-6 text-sm text-slate-500">No clerk reviews submitted yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {analytics.allActions.map((act, idx) => (
                  <li key={`${act.invoiceId}-${idx}`} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <Link
                        to={`/invoices/${act.invoiceId}`}
                        className="truncate font-medium text-[#0f2942] hover:underline"
                      >
                        {act.vendor}
                      </Link>
                      <p className="text-slate-500">
                        <span className="capitalize font-medium">{act.action}</span> by {act.clerk} (Rev {act.revision})
                        {act.notes ? ` — "${act.notes}"` : ""}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <StatusBadge status={act.status} />
                      <span className="text-[11px] text-slate-400">
                        {formatDateTime(act.timestamp)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Full Extracted Invoice Information Table with Search, Filter & Expandable Line Items */}
      <Card>
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle id="analytics-extracted-heading" className="text-sm">
                All Extracted Invoice Information ({filteredInvoices.length})
              </CardTitle>
              <CardDescription>
                Click any row&apos;s item count to inspect extracted line items inline
              </CardDescription>
            </div>
            <search className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-60">
                <label htmlFor="analytics-search" className="visually-hidden">
                  Search extracted invoices
                </label>
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <Input
                  id="analytics-search"
                  type="search"
                  value={tableQuery}
                  onChange={(e) => setTableQuery(e.target.value)}
                  placeholder="Filter vendor or invoice #"
                  className="min-h-[36px] pl-8 text-xs"
                />
              </div>
              <select
                aria-label="Filter extracted table by status"
                value={tableStatus}
                onChange={(e) => setTableStatus(e.target.value as "all" | InvoiceStatus)}
                className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
              >
                <option value="all">All statuses</option>
                <option value="approved">Approved</option>
                <option value="pending_review">Pending review</option>
                <option value="needs_review">Needs review</option>
                <option value="rejected">Rejected</option>
                <option value="failed">Failed</option>
              </select>
            </search>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {filteredInvoices.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-slate-500">
              No matching invoices found.
            </p>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="analytics-extracted-heading"
              className="table-wrapper"
            >
              <table className="w-full border-collapse text-left text-xs">
                <caption className="visually-hidden">All extracted invoice data</caption>
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th scope="col" className="px-4 py-3">Vendor / File</th>
                    <th scope="col" className="px-3 py-3">Invoice #</th>
                    <th scope="col" className="px-3 py-3">Invoice Date</th>
                    <th scope="col" className="px-3 py-3">Due Date</th>
                    <th scope="col" className="px-3 py-3">Line Items</th>
                    <th scope="col" className="px-3 py-3">Subtotal</th>
                    <th scope="col" className="px-3 py-3">Tax</th>
                    <th scope="col" className="px-3 py-3">Total</th>
                    <th scope="col" className="px-3 py-3">Status</th>
                    <th scope="col" className="px-4 py-3 text-right">Open</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredInvoices.map((inv) => {
                    const isExpanded = Boolean(expandedIds[inv.id]);
                    return (
                      <React.Fragment key={inv.id}>
                        <tr className="hover:bg-slate-50/80">
                          <td className="px-4 py-3 font-medium text-slate-900">
                            <div>{inv.data.vendor || "Unidentified vendor"}</div>
                            <div className="max-w-[180px] truncate text-[11px] font-normal text-slate-400">
                              {inv.filename}
                            </div>
                          </td>
                          <td className="px-3 py-3 font-mono text-slate-700">
                            {inv.data.invoice_number || "—"}
                          </td>
                          <td className="px-3 py-3 text-slate-600 whitespace-nowrap">
                            {formatDate(inv.data.invoice_date)}
                          </td>
                          <td className="px-3 py-3 text-slate-600 whitespace-nowrap">
                            {formatDate(inv.data.due_date)}
                          </td>
                          <td className="px-3 py-3">
                            {inv.data.line_items.length > 0 ? (
                              <button
                                type="button"
                                onClick={() => toggleExpand(inv.id)}
                                aria-expanded={isExpanded}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 font-medium text-slate-700 hover:bg-slate-200 cursor-pointer"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                                ) : (
                                  <ChevronRight className="h-3 w-3" aria-hidden="true" />
                                )}
                                {inv.data.line_items.length} item{inv.data.line_items.length > 1 ? "s" : ""}
                              </button>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                            {formatCurrency(inv.data.subtotal, inv.data.currency)}
                          </td>
                          <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                            {formatCurrency(inv.data.tax, inv.data.currency)}
                          </td>
                          <td className="px-3 py-3 font-semibold text-[#0f2942] whitespace-nowrap">
                            {formatCurrency(inv.data.total, inv.data.currency)}
                          </td>
                          <td className="px-3 py-3">
                            <StatusBadge status={inv.status} />
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Link
                              to={`/invoices/${inv.id}`}
                              className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-[#0f2942] hover:bg-slate-50"
                            >
                              View
                            </Link>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-slate-50/70">
                            <td colSpan={10} className="px-6 py-3">
                              <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                  Extracted Line Items
                                </p>
                                <div className="space-y-1.5">
                                  {inv.data.line_items.map((item, idx) => (
                                    <div
                                      key={idx}
                                      className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1 text-xs last:border-0 last:pb-0"
                                    >
                                      <span className="font-medium text-slate-800">
                                        {item.description || "—"}
                                      </span>
                                      <span className="text-slate-500">
                                        Qty: {item.quantity ?? "—"} × Unit: {item.unit_price ?? "—"} ={" "}
                                        <strong className="text-slate-900">{item.amount ?? "—"}</strong>
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
