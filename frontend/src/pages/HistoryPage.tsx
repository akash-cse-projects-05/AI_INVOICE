import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CopyCheck, Download, Search } from "lucide-react";
import { fetchInvoices, getApprovedCsvExportUrl, getApprovedJsonExportUrl } from "@/lib/api";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { Invoice, InvoiceStatus } from "@/types/invoice";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";

export function HistoryPage() {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | InvoiceStatus>("all");

  useEffect(() => {
    setLoading(true);
    fetchInvoices({ limit: 200 })
      .then((res) => setInvoices(res.items))
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load invoice history")
      )
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (statusFilter !== "all" && inv.status !== statusFilter) return false;
      if (!q) return true;
      const vendor = (inv.data.vendor || "").toLowerCase();
      const invNum = (inv.data.invoice_number || "").toLowerCase();
      return vendor.includes(q) || invNum.includes(q);
    });
  }, [invoices, query, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0f2942]">
            Invoice History
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Search processed records by vendor or invoice number and export approved invoices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href={getApprovedJsonExportUrl()}
            download="approved_invoices.json"
            className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-[#0f2942] shadow-2xs transition-all hover:bg-slate-50 active:scale-[0.98]"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export Approved JSON
          </a>
          <a
            href={getApprovedCsvExportUrl()}
            download="approved_invoices.csv"
            className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-[#163a5c] to-[#0f2942] px-4 py-2 text-sm font-medium text-white apple-btn-shadow transition-all hover:from-[#1d4973] hover:to-[#12314f] active:scale-[0.98]"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export Approved CSV
          </a>
        </div>
      </div>

      <Card>
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle id="history-table-heading">
              All Records ({filtered.length})
            </CardTitle>

            <search className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-72">
                <label htmlFor="history-search" className="visually-hidden">
                  Search by vendor or invoice number
                </label>
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <Input
                  id="history-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search vendor or invoice #"
                  className="pl-9"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </div>

              <div>
                <label htmlFor="history-status-filter" className="visually-hidden">
                  Filter by status
                </label>
                <select
                  id="history-status-filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as "all" | InvoiceStatus)}
                  className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-700 shadow-2xs focus:border-teal-600 focus:outline-none"
                >
                  <option value="all">All statuses</option>
                  <option value="pending_review">Pending review</option>
                  <option value="needs_review">Needs review</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                  <option value="failed">Failed</option>
                </select>
              </div>
            </search>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {error && (
            <div role="alert" className="m-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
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
            <div className="px-6 py-14 text-center text-sm text-slate-500">
              No invoice records found.
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="history-table-heading"
              className="table-wrapper"
            >
              <table className="w-full border-collapse text-left text-sm">
                <caption className="visually-hidden">Invoice processing history</caption>
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th scope="col" className="px-6 py-3.5">Vendor</th>
                    <th scope="col" className="px-4 py-3.5">Invoice #</th>
                    <th scope="col" className="px-4 py-3.5">Date</th>
                    <th scope="col" className="px-4 py-3.5">Total</th>
                    <th scope="col" className="px-4 py-3.5">Status</th>
                    <th scope="col" className="px-6 py-3.5 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50/80">
                      <td className="px-6 py-3.5 font-medium text-slate-900">
                        <div className="flex items-center gap-2">
                          <span>{inv.data.vendor || "Unidentified vendor"}</span>
                          {inv.duplicate_suspected && (
                            <CopyCheck
                              className="h-3.5 w-3.5 text-rose-500"
                              aria-label="Duplicate suspected"
                            />
                          )}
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
                      <td className="px-6 py-3.5 text-right">
                        <Link
                          to={`/invoices/${inv.id}`}
                          className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-[#0f2942] shadow-2xs hover:bg-slate-50"
                        >
                          Open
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
