import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Calculator,
  CheckCircle2,
  CopyCheck,
  Download,
  ExternalLink,
  History,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  ApiError,
  fetchInvoiceById,
  getInvoiceFileUrl,
  getInvoiceJsonUrl,
  submitInvoiceReview,
} from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/utils";
import type {
  Invoice,
  InvoiceData,
  LineItem,
  ReviewAction,
} from "@/types/invoice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";

function toInputValue(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "";
  return String(val);
}

function normalizeFormPayload(data: InvoiceData): InvoiceData {
  const cleanNum = (v: string | number | null | undefined) => {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s === "" ? null : s;
  };
  const cleanStr = (v: string | null | undefined) => {
    if (!v) return null;
    const s = v.trim();
    return s === "" ? null : s;
  };

  return {
    vendor: cleanStr(data.vendor),
    invoice_number: cleanStr(data.invoice_number),
    invoice_date: cleanStr(data.invoice_date),
    due_date: cleanStr(data.due_date),
    currency: cleanStr(data.currency)?.toUpperCase() ?? null,
    line_items: data.line_items.map((item) => ({
      description: cleanStr(item.description),
      quantity: cleanNum(item.quantity),
      unit_price: cleanNum(item.unit_price),
      amount: cleanNum(item.amount),
    })),
    subtotal: cleanNum(data.subtotal),
    tax: cleanNum(data.tax),
    discount: cleanNum(data.discount),
    total: cleanNum(data.total),
  };
}

export function ReviewPage() {
  const { id } = useParams<{ id: string }>();
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [formData, setFormData] = useState<InvoiceData | null>(null);
  const [clerk, setClerk] = useState("Demo Clerk");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState<ReviewAction | null>(null);
  const [activeTab, setActiveTab] = useState<"original" | "edit" | "history">("original");
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadInvoice = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const inv = await fetchInvoiceById(id);
      setInvoice(inv);
      setFormData(structuredClone(inv.data));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invoice");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadInvoice();
  }, [loadInvoice]);

  if (loading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-teal-600" aria-hidden="true" />
          Loading invoice details…
        </div>
      </div>
    );
  }

  if (!invoice || !formData) {
    return (
      <div className="space-y-4">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0f2942] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Dashboard
        </Link>
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
          {error || "Invoice not found."}
        </div>
      </div>
    );
  }

  const isCompleted = invoice.status === "approved" || invoice.status === "rejected";
  const fileUrl = getInvoiceFileUrl(invoice.id);
  const isPdf = invoice.content_type === "application/pdf";

  const updateField = <K extends keyof InvoiceData>(key: K, value: InvoiceData[K]) => {
    setFormData((prev) => (prev ? { ...prev, [key]: value } : prev));
    setSuccessMsg(null);
  };

  const updateLineItem = (idx: number, patch: Partial<LineItem>) => {
    setFormData((prev) => {
      if (!prev) return prev;
      const nextItems = prev.line_items.map((item, i) =>
        i === idx ? { ...item, ...patch } : item
      );
      return { ...prev, line_items: nextItems };
    });
    setSuccessMsg(null);
  };

  const addLineItem = () => {
    setFormData((prev) =>
      prev
        ? {
            ...prev,
            line_items: [
              ...prev.line_items,
              { description: "", quantity: "1", unit_price: "0.00", amount: "0.00" },
            ],
          }
        : prev
    );
  };

  const removeLineItem = (idx: number) => {
    setFormData((prev) =>
      prev
        ? {
            ...prev,
            line_items: prev.line_items.filter((_, i) => i !== idx),
          }
        : prev
    );
  };

  const autoCalculateTotals = () => {
    setFormData((prev) => {
      if (!prev) return prev;
      let runningSubtotal = 0;
      const updatedItems = prev.line_items.map((item) => {
        const qty = Number(item.quantity);
        const price = Number(item.unit_price);
        if (!Number.isNaN(qty) && !Number.isNaN(price) && item.quantity !== null && item.unit_price !== null && item.quantity !== "" && item.unit_price !== "") {
          const amt = Number((qty * price).toFixed(2));
          runningSubtotal += amt;
          return { ...item, amount: amt.toFixed(2) };
        }
        const existingAmt = Number(item.amount);
        if (!Number.isNaN(existingAmt) && item.amount !== null && item.amount !== "") {
          runningSubtotal += existingAmt;
        }
        return item;
      });
      const subtotalVal = updatedItems.length > 0 ? runningSubtotal : Number(prev.subtotal || 0);
      const taxVal = Number(prev.tax || 0);
      const discountVal = Number(prev.discount || 0);
      const totalVal = subtotalVal + (Number.isNaN(taxVal) ? 0 : taxVal) - (Number.isNaN(discountVal) ? 0 : discountVal);
      return {
        ...prev,
        line_items: updatedItems,
        subtotal: subtotalVal.toFixed(2),
        total: totalVal.toFixed(2),
      };
    });
    setSuccessMsg("Recalculated line amounts, subtotal, and total.");
  };

  const handleAction = async (action: ReviewAction) => {
    if (isCompleted || submitting) return;
    if (!clerk.trim()) {
      setError("Please enter your clerk name before submitting.");
      return;
    }

    setSubmitting(action);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await submitInvoiceReview(invoice.id, {
        data: normalizeFormPayload(formData),
        action,
        revision: invoice.revision,
        clerk: clerk.trim(),
        notes: notes.trim(),
      });
      setInvoice(updated);
      setFormData(structuredClone(updated.data));
      setNotes("");
      setSuccessMsg(
        action === "approve"
          ? "Invoice approved successfully."
          : action === "reject"
            ? "Invoice rejected."
            : "Corrections saved and revalidated."
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError(`${err.message} Click Refresh to load the latest revision.`);
      } else if (err instanceof ApiError && err.status === 422) {
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : "Failed to submit review");
      }
    } finally {
      setSubmitting(null);
    }
  };

  const approveDisabled = isCompleted || submitting !== null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#0f2942]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Dashboard
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-[#0f2942]">
              {invoice.data.vendor || invoice.filename}
            </h1>
            <StatusBadge status={invoice.status} />
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
              Rev {invoice.revision}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadInvoice} disabled={submitting !== null}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Reload
          </Button>
          <a
            href={fileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            Open Original
          </a>
          <a
            href={getInvoiceFileUrl(invoice.id, true)}
            download={invoice.filename}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download
          </a>
          <a
            href={getInvoiceJsonUrl(invoice.id)}
            download={`invoice_${invoice.id}.json`}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            JSON
          </a>
        </div>
      </div>

      {/* Error / Status Banners */}
      {invoice.status === "failed" && invoice.error_message && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <strong>AI Extraction Failed:</strong> {invoice.error_message}. Switch to Review & Edit to enter fields manually.
        </div>
      )}

      {successMsg && (
        <div role="status" aria-live="polite" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          {successMsg}
        </div>
      )}

      {/* Split Screen: Preview Left, Editable Form Right */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Document Preview */}
        <Card className="xl:col-span-5 overflow-hidden">
          <CardHeader className="border-b border-slate-100 py-4">
            <CardTitle className="text-sm">Original Document ({invoice.page_count} page{invoice.page_count > 1 ? "s" : ""})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {isPdf ? (
              <iframe
                title={`Original invoice ${invoice.filename}`}
                src={fileUrl}
                className="h-[680px] w-full border-0 bg-slate-100"
              />
            ) : (
              <div className="flex max-h-[680px] items-center justify-center overflow-auto bg-slate-100 p-4">
                <img
                  src={fileUrl}
                  alt={`Original invoice ${invoice.filename}`}
                  className="max-h-[640px] w-auto rounded-lg object-contain shadow-sm"
                />
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right: Clean Segmented Tabs (Review & Edit | Original AI Snapshot | Audit History) */}
        <div className="space-y-4 xl:col-span-7">
          <div
            role="tablist"
            aria-label="Invoice detail views"
            className="inline-flex w-full sm:w-auto rounded-2xl bg-slate-200/70 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "original"}
              onClick={() => setActiveTab("original")}
              className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium transition-all cursor-pointer ${
                activeTab === "original"
                  ? "bg-white text-[#0f2942] shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Lock className="h-3 w-3" aria-hidden="true" />
              Original AI (Read-Only)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "edit"}
              onClick={() => setActiveTab("edit")}
              className={`flex-1 sm:flex-none rounded-xl px-4 py-2 text-xs font-medium transition-all cursor-pointer ${
                activeTab === "edit"
                  ? "bg-white text-[#0f2942] shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Review & Edit
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "history"}
              onClick={() => setActiveTab("history")}
              className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium transition-all cursor-pointer ${
                activeTab === "history"
                  ? "bg-white text-[#0f2942] shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <History className="h-3 w-3" aria-hidden="true" />
              History ({invoice.review_history.length})
            </button>
          </div>

          {activeTab === "original" && (
            invoice.original_extraction ? (
              <Card className="border-slate-200/90 bg-white">
                <CardHeader className="border-b border-slate-100 py-4">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <Lock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      Original AI Extraction
                    </CardTitle>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                      Read-only snapshot
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5 pt-5 text-xs">
                  <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                    <div>
                      <dt className="text-slate-400">Vendor</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">
                        {invoice.original_extraction.vendor || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Invoice #</dt>
                      <dd className="mt-0.5 font-mono font-medium text-slate-900">
                        {invoice.original_extraction.invoice_number || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Currency</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">
                        {invoice.original_extraction.currency || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Invoice Date</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">
                        {invoice.original_extraction.invoice_date || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Due Date</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">
                        {invoice.original_extraction.due_date || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Total</dt>
                      <dd className="mt-0.5 font-semibold text-[#0f2942]">
                        {formatCurrency(
                          invoice.original_extraction.total,
                          invoice.original_extraction.currency
                        )}
                      </dd>
                    </div>
                  </dl>

                  {invoice.original_extraction.line_items.length > 0 && (
                    <div className="overflow-x-auto rounded-xl border border-slate-200/80 bg-white">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-100 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                            <th scope="col" className="px-3 py-2">Description</th>
                            <th scope="col" className="px-2 py-2 text-right">Qty</th>
                            <th scope="col" className="px-2 py-2 text-right">Unit Price</th>
                            <th scope="col" className="px-3 py-2 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {invoice.original_extraction.line_items.map((item, idx) => (
                            <tr key={idx}>
                              <td className="px-3 py-2 text-slate-800">
                                {item.description || "—"}
                              </td>
                              <td className="px-2 py-2 text-right text-slate-600">
                                {item.quantity ?? "—"}
                              </td>
                              <td className="px-2 py-2 text-right text-slate-600">
                                {item.unit_price ?? "—"}
                              </td>
                              <td className="px-3 py-2 text-right font-medium text-slate-900">
                                {item.amount ?? "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-3 text-slate-600">
                    <div className="flex flex-wrap gap-6">
                      <span>
                        Subtotal:{" "}
                        <strong className="text-slate-900">
                          {formatCurrency(
                            invoice.original_extraction.subtotal,
                            invoice.original_extraction.currency
                          )}
                        </strong>
                      </span>
                      <span>
                        Tax:{" "}
                        <strong className="text-slate-900">
                          {formatCurrency(
                            invoice.original_extraction.tax,
                            invoice.original_extraction.currency
                          )}
                        </strong>
                      </span>
                      <span>
                        Discount:{" "}
                        <strong className="text-slate-900">
                          {formatCurrency(
                            invoice.original_extraction.discount,
                            invoice.original_extraction.currency
                          )}
                        </strong>
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="teal"
                      size="sm"
                      onClick={() => setActiveTab("edit")}
                    >
                      Proceed to Review & Edit →
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="py-10 text-center text-sm text-slate-500">
                  No original AI extraction available (extraction failed).
                </CardContent>
              </Card>
            )
          )}

          {activeTab === "history" && (
            <Card>
              <CardHeader className="border-b border-slate-100 py-4">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <History className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  Audit & Review History
                </CardTitle>
              </CardHeader>
              <CardContent className="divide-y divide-slate-100 pt-2">
                {invoice.review_history.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    No review actions recorded yet.
                  </p>
                ) : (
                  invoice.review_history.map((entry, idx) => (
                    <div key={idx} className="flex items-start justify-between py-3 text-xs">
                      <div>
                        <p className="font-medium text-slate-900">
                          <span className="capitalize">{entry.action}</span> by {entry.clerk}
                          <span className="ml-2 text-slate-400">(Rev {entry.revision})</span>
                        </p>
                        {entry.notes && (
                          <p className="mt-0.5 text-slate-600">{entry.notes}</p>
                        )}
                        {entry.previous_data && entry.new_data && (
                          <details className="mt-2 text-slate-600">
                            <summary className="cursor-pointer">View before and after</summary>
                            <pre className="overflow-auto">Before: {JSON.stringify(entry.previous_data, null, 2)}</pre>
                            <pre className="overflow-auto">After: {JSON.stringify(entry.new_data, null, 2)}</pre>
                          </details>
                        )}
                      </div>
                      <span className="text-slate-400 whitespace-nowrap">
                        {formatDateTime(entry.timestamp)}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          )}

          {activeTab === "edit" && (
            <div className="space-y-6">
              <Card>
                <CardHeader className="border-b border-slate-100 py-4">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm">Extracted Invoice Fields</CardTitle>
                {isCompleted && (
                  <span className="text-xs font-medium text-slate-500">
                    Read-only (invoice {invoice.status})
                  </span>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-5 pt-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="field-vendor">Vendor Name *</Label>
                  <Input
                    id="field-vendor"
                    value={toInputValue(formData.vendor)}
                    disabled={isCompleted}
                    onChange={(e) => updateField("vendor", e.target.value)}
                    placeholder="e.g. Acme Municipal Supplies"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="field-invoice-number">Invoice Number *</Label>
                  <Input
                    id="field-invoice-number"
                    value={toInputValue(formData.invoice_number)}
                    disabled={isCompleted}
                    onChange={(e) => updateField("invoice_number", e.target.value)}
                    placeholder="INV-1001"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="field-currency">Currency *</Label>
                  <select
                    id="field-currency"
                    value={toInputValue(formData.currency) || ""}
                    disabled={isCompleted}
                    onChange={(e) => updateField("currency", e.target.value)}
                    className="flex min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-2xs transition-colors focus:border-teal-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="">Select currency…</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€ → USD)</option>
                    <option value="GBP">GBP (£ → USD)</option>
                    <option value="CAD">CAD (→ USD)</option>
                    <option value="AUD">AUD (→ USD)</option>
                    <option value="INR">INR (→ USD)</option>
                    <option value="CHF">CHF (→ USD)</option>
                    <option value="JPY">JPY (→ USD)</option>
                    <option value="SGD">SGD (→ USD)</option>
                    <option value="NZD">NZD (→ USD)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="field-invoice-date">Invoice Date *</Label>
                  <Input
                    id="field-invoice-date"
                    type="date"
                    value={/^\d{4}-\d{2}-\d{2}$/.test(toInputValue(formData.invoice_date)) ? toInputValue(formData.invoice_date) : ""}
                    disabled={isCompleted}
                    onChange={(e) => updateField("invoice_date", e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="field-due-date">Due Date</Label>
                  <Input
                    id="field-due-date"
                    type="date"
                    value={/^\d{4}-\d{2}-\d{2}$/.test(toInputValue(formData.due_date)) ? toInputValue(formData.due_date) : ""}
                    disabled={isCompleted}
                    onChange={(e) => updateField("due_date", e.target.value)}
                  />
                </div>
              </div>

              {/* Line Items */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Line Items ({formData.line_items.length})
                  </h3>
                  {!isCompleted && (
                    <div className="flex items-center gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={autoCalculateTotals}>
                        <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                        Auto-calculate
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={addLineItem}>
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        Add Item
                      </Button>
                    </div>
                  )}
                </div>

                {formData.line_items.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                    No line items. Click "Add Item" to insert one.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {formData.line_items.map((item, idx) => (
                      <div
                        key={idx}
                        className="grid grid-cols-12 gap-2 rounded-xl border border-slate-200/80 bg-slate-50/50 p-2.5"
                      >
                        <div className="col-span-12 sm:col-span-5">
                          <Label htmlFor={`li-desc-${idx}`} className="text-[11px]">
                            Description
                          </Label>
                          <Input
                            id={`li-desc-${idx}`}
                            value={toInputValue(item.description)}
                            disabled={isCompleted}
                            onChange={(e) => updateLineItem(idx, { description: e.target.value })}
                            className="mt-1 min-h-[36px] text-xs"
                          />
                        </div>
                        <div className="col-span-4 sm:col-span-2">
                          <Label htmlFor={`li-qty-${idx}`} className="text-[11px]">
                            Qty
                          </Label>
                          <Input
                            id={`li-qty-${idx}`}
                            value={toInputValue(item.quantity)}
                            disabled={isCompleted}
                            onChange={(e) => updateLineItem(idx, { quantity: e.target.value })}
                            className="mt-1 min-h-[36px] text-xs"
                          />
                        </div>
                        <div className="col-span-4 sm:col-span-2">
                          <Label htmlFor={`li-price-${idx}`} className="text-[11px]">
                            Unit Price
                          </Label>
                          <Input
                            id={`li-price-${idx}`}
                            value={toInputValue(item.unit_price)}
                            disabled={isCompleted}
                            onChange={(e) => updateLineItem(idx, { unit_price: e.target.value })}
                            className="mt-1 min-h-[36px] text-xs"
                          />
                        </div>
                        <div className="col-span-4 sm:col-span-2">
                          <Label htmlFor={`li-amt-${idx}`} className="text-[11px]">
                            Amount
                          </Label>
                          <Input
                            id={`li-amt-${idx}`}
                            value={toInputValue(item.amount)}
                            disabled={isCompleted}
                            onChange={(e) => updateLineItem(idx, { amount: e.target.value })}
                            className="mt-1 min-h-[36px] text-xs"
                          />
                        </div>
                        <div className="col-span-12 sm:col-span-1 flex items-end justify-end">
                          {!isCompleted && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`Remove line item ${idx + 1}`}
                              onClick={() => removeLineItem(idx)}
                              className="h-9 w-9 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Totals */}
              <div className="grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="field-subtotal">Subtotal</Label>
                  <Input
                    id="field-subtotal"
                    value={toInputValue(formData.subtotal)}
                    disabled={isCompleted}
                    onChange={(e) => updateField("subtotal", e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="field-tax">Tax</Label>
                  <Input
                    id="field-tax"
                    value={toInputValue(formData.tax)}
                    disabled={isCompleted}
                    onChange={(e) => updateField("tax", e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="field-discount">Discount</Label>
                  <Input
                    id="field-discount"
                    value={toInputValue(formData.discount)}
                    disabled={isCompleted}
                    onChange={(e) => updateField("discount", e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="field-total">Total *</Label>
                  <Input
                    id="field-total"
                    value={toInputValue(formData.total)}
                    disabled={isCompleted}
                    onChange={(e) => updateField("total", e.target.value)}
                    className="font-semibold text-[#0f2942]"
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Clerk Review Actions */}
          <Card>
            <CardHeader className="border-b border-slate-100 py-4">
              <CardTitle className="text-sm">Clerk Review & Sign-off</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="clerk-name">Clerk Name *</Label>
                  <Input
                    id="clerk-name"
                    value={clerk}
                    disabled={isCompleted}
                    onChange={(e) => setClerk(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="review-notes">Clerk Comments / Review Notes</Label>
                  <Textarea
                    id="review-notes"
                    value={notes}
                    disabled={isCompleted}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Comment on any corrections made, missing fields, duplicate status, or approval/rejection reason..."
                  />
                </div>
              </div>

              {!isCompleted && (
                <div className="space-y-3 pt-2">
                  {invoice.duplicate_suspected && (
                    <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">
                      <CopyCheck className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                      <div>
                        <p className="font-semibold">Potential Duplicate Detected</p>
                        <p className="text-rose-800">
                          Matches existing record ({invoice.duplicate_matches.map((m) => `${m.match_type.replace(/_/g, " ")} [${m.status}]`).join(", ")}).
                        </p>
                      </div>
                    </div>
                  )}

                  {invoice.warnings.length > 0 && (
                    <div role="region" aria-label="Missing or invalid fields" className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                        Missing / Validation Issues ({invoice.warnings.length})
                      </div>
                      <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                        {invoice.warnings.map((w, idx) => (
                          <li key={`${w.code}-${idx}`}>
                            <span className="font-medium uppercase">{w.severity}:</span> {w.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {error && (
                    <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                      {error}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-end gap-3">
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={submitting !== null}
                      onClick={() => handleAction("reject")}
                    >
                      {submitting === "reject" ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-4 w-4" aria-hidden="true" />
                      )}
                      Reject
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      disabled={submitting !== null}
                      onClick={() => handleAction("save")}
                    >
                      {submitting === "save" ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Save className="h-4 w-4" aria-hidden="true" />
                      )}
                      Save Corrections
                    </Button>

                    <Button
                      type="button"
                      variant="approve"
                      disabled={approveDisabled}
                      onClick={() => handleAction("approve")}
                    >
                      {submitting === "approve" ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      )}
                      Approve Invoice
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
