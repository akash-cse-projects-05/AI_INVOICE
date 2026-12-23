import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  Clock,
  CopyCheck,
  DollarSign,
  FileText,
  FileUp,
  Loader2,
  RefreshCw,
  Search,
} from "lucide-react";
import { approveAllValidInvoices, fetchInvoices } from "@/lib/api";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { Invoice, InvoiceStatus } from "@/types/invoice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";

const STATUS_FILTERS: Array<{ value: "all" | InvoiceStatus; label: string }> = [
  { value: "all", label: "All" },
  { value: "pending_review", label: "Pending review" },
  { value: "needs_review", label: "Needs review" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
];

export function DashboardPage() {
  const navigate = useNavigate();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [approvingAll, setApprovingAll] = useState(false);
  const [batchMessage, setBatchMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | InvoiceStatus>("all");

  const loadInvoices = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchInvoices({ limit: 100 });
      setInvoices(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invoices");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInvoices();
  }, []);

  const stats = useMemo(() => {
    const total = invoices.length;
    const pending = invoices.filter((i) => i.status === "pending_review").length;
    const approved = invoices.filter((i) => i.status === "approved").length;
    const flagged = invoices.filter(
      (i) => i.status === "needs_review" || i.duplicate_suspected || i.status === "failed"
    ).length;
    const approvable = invoices.filter(
      (i) =>
        (i.status === "pending_review" || i.status === "needs_review") &&
        i.can_approve &&
        !i.duplicate_suspected
    ).length;
    const duplicates = invoices.filter((i) => i.duplicate_suspected).length;
    const totalsByCurrency: Record<string, number> = {};
    for (const inv of invoices) {
      if (inv.data.total !== null && inv.data.total !== undefined && inv.data.total !== "") {
        const n = Number(inv.data.total);
        if (!Number.isNaN(n)) {
          const cur = (inv.data.currency || "USD").toUpperCase();
          totalsByCurrency[cur] = (totalsByCurrency[cur] || 0) + n;
        }
      }
    }
    const overallCost =
      Object.keys(totalsByCurrency).length === 0
        ? "—"
        : Object.entries(totalsByCurrency)
            .map(([cur, sum]) => formatCurrency(sum, cur))
            .join(" + ");
    return { total, pending, approved, flagged, approvable, duplicates, overallCost };
  }, [invoices]);

  const handleApproveAll = async () => {
    if (approvingAll || stats.approvable === 0) return;
    setApprovingAll(true);
    setError(null);
    setBatchMessage(null);
    try {
      const res = await approveAllValidInvoices();
      setBatchMessage(
        `Approved ${res.approved} valid invoice(s)${
          res.skipped > 0 ? ` (${res.skipped} skipped due to warnings or duplicates)` : ""
        }.`
      );
      await loadInvoices();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Batch approval failed");
    } finally {
      setApprovingAll(false);
    }
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (statusFilter !== "all" && inv.status !== statusFilter) return false;
      if (!q) return true;
      const vendor = (inv.data.vendor || "").toLowerCase();
      const invNum = (inv.data.invoice_number || "").toLowerCase();
      const file = inv.filename.toLowerCase();
      return vendor.includes(q) || invNum.includes(q) || file.includes(q);
    });
  }, [invoices, searchQuery, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0f2942]">
            Invoice Processing Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Review AI-extracted council invoices, resolve validation warnings, and approve payments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="outline"
            onClick={loadInvoices}
            disabled={loading || approvingAll}
            aria-label="Refresh invoices"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Refresh
          </Button>
          <Button
            variant="approve"
            onClick={handleApproveAll}
            disabled={stats.approvable === 0 || approvingAll || loading}
          >
            {approvingAll ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCheck className="h-4 w-4" aria-hidden="true" />
            )}
            Approve All Valid ({stats.approvable})
          </Button>
          <Button variant="teal" size="default" onClick={() => navigate("/upload")}>
            <FileUp className="h-4 w-4" aria-hidden="true" />
            Upload Invoice
          </Button>
        </div>
      </div>

      {batchMessage && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
        >
          {batchMessage}
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card>
          <CardContent className="flex items-center justify-between p-5">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Total Invoices
              </p>
              <p className="mt-1.5 text-3xl font-semibold text-[#0f2942]">{stats.total}</p>
            </div>
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-[#0f2942]">
              <FileText className="h-5 w-5" aria-hidden="true" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between p-5">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Overall Cost
              </p>
              <p
                className="mt-1.5 truncate text-2xl font-semibold text-[#0f2942]"
                title={stats.overallCost}
              >
                {stats.overallCost}
              </p>
            </div>
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-600">
              <DollarSign className="h-5 w-5" aria-hidden="true" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between p-5">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Pending Review
              </p>
              <p className="mt-1.5 text-3xl font-semibold text-blue-700">{stats.pending}</p>
            </div>
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
              <Clock className="h-5 w-5" aria-hidden="true" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between p-5">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Approved
              </p>
              <p className="mt-1.5 text-3xl font-semibold text-emerald-700">{stats.approved}</p>
            </div>
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between p-5">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Duplicates / Flagged
              </p>
              <p className="mt-1.5 text-3xl font-semibold text-amber-700">
                {stats.duplicates} <span className="text-sm font-normal text-slate-400">/ {stats.flagged}</span>
              </p>
            </div>
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters & Recent Invoices */}
      <Card>
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <CardTitle id="recent-invoices-heading">Recent Invoices</CardTitle>

            <search className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-72">
                <label htmlFor="dashboard-search" className="visually-hidden">
                  Search by vendor, invoice number, or filename
                </label>
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <Input
                  id="dashboard-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search vendor or invoice #"
                  className="pl-9"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </div>

              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
                {STATUS_FILTERS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => setStatusFilter(f.value)}
                    aria-pressed={statusFilter === f.value}
                    className={`rounded-full px-3 py-1.5 text-xs font-medium transition-all cursor-pointer min-h-[34px] ${
                      statusFilter === f.value
                        ? "bg-[#0f2942] text-white shadow-xs"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200/80"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </search>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {error && (
            <div
              role="alert"
              className="m-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
            >
              {error}
            </div>
          )}

          {loading ? (
            <div className="space-y-3 p-6">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-12 animate-pulse rounded-xl bg-slate-100" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                <FileText className="h-6 w-6" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-medium text-slate-800">
                No invoices match your criteria
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Upload a PDF or image invoice to begin AI extraction.
              </p>
              <Button variant="teal" className="mt-4" onClick={() => navigate("/upload")}>
                <FileUp className="h-4 w-4" aria-hidden="true" />
                Upload Invoice
              </Button>
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="recent-invoices-heading"
              className="table-wrapper"
            >
              <table className="w-full border-collapse text-left text-sm">
                <caption className="visually-hidden">Recent council invoices</caption>
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th scope="col" className="px-6 py-3.5">Vendor</th>
                    <th scope="col" className="px-4 py-3.5">Invoice #</th>
                    <th scope="col" className="px-4 py-3.5">Date</th>
                    <th scope="col" className="px-4 py-3.5">Total</th>
                    <th scope="col" className="px-4 py-3.5">Status</th>
                    <th scope="col" className="px-4 py-3.5">Flags</th>
                    <th scope="col" className="px-6 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.slice(0, 20).map((inv) => (
                    <tr
                      key={inv.id}
                      className="transition-colors hover:bg-slate-50/80"
                    >
                      <td className="px-6 py-3.5 font-medium text-slate-900">
                        <div>{inv.data.vendor || "Unidentified vendor"}</div>
                        <div className="text-xs font-normal text-slate-400 truncate max-w-[220px]">
                          {inv.filename}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-slate-700">
                        {inv.data.invoice_number || "—"}
                      </td>
                      <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap">
                        {formatDate(inv.data.invoice_date || inv.created_at)}
                      </td>
                      <td className="px-4 py-3.5 font-medium text-slate-900 whitespace-nowrap">
                        {formatCurrency(inv.data.total, inv.data.currency)}
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusBadge status={inv.status} />
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-1.5">
                          {inv.duplicate_suspected && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 border border-rose-200">
                              <CopyCheck className="h-3 w-3" aria-hidden="true" />
                              Duplicate
                            </span>
                          )}
                          {inv.warnings.length > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 border border-amber-200">
                              {inv.warnings.length} warning{inv.warnings.length > 1 ? "s" : ""}
                            </span>
                          )}
                          {!inv.duplicate_suspected && inv.warnings.length === 0 && (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-3.5 text-right">
                        <Link
                          to={`/invoices/${inv.id}`}
                          className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-[#0f2942] shadow-2xs transition-colors hover:bg-slate-50"
                        >
                          {inv.status === "approved" || inv.status === "rejected"
                            ? "View"
                            : "Review"}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
