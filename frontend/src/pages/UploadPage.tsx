import React, { useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCheck,
  CheckCircle2,
  CopyCheck,
  DollarSign,
  FileCheck2,
  FileUp,
  Loader2,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import { approveAllValidInvoices, uploadInvoiceFile } from "@/lib/api";
import { formatCurrency } from "@/lib/utils";
import type { Invoice } from "@/types/invoice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/StatusBadge";

const MAX_SIZE_BYTES = 20 * 1024 * 1024;
const ALLOWED_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".webp"];

interface QueuedFile {
  id: string;
  file: File;
  status: "queued" | "processing" | "done" | "error";
  error?: string;
  invoice?: Invoice;
}

export function UploadPage() {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [batchDone, setBatchDone] = useState(false);
  const [approvingAll, setApprovingAll] = useState(false);
  const [batchApproveMsg, setBatchApproveMsg] = useState<string | null>(null);

  const validateFile = (file: File): string | null => {
    const ext = "." + (file.name.split(".").pop()?.toLowerCase() || "");
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      return "Unsupported file type (PDF, PNG, JPG, JPEG, WebP only).";
    }
    if (file.size === 0) {
      return "File is empty.";
    }
    if (file.size > MAX_SIZE_BYTES) {
      return "Exceeds 20 MB limit.";
    }
    return null;
  };

  const addFilesToQueue = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setBatchDone(false);
    setBatchApproveMsg(null);

    const additions: QueuedFile[] = Array.from(fileList).map((file, idx) => {
      const err = validateFile(file);
      return {
        id: `${file.name}-${file.size}-${Date.now()}-${idx}`,
        file,
        status: err ? "error" : "queued",
        error: err ?? undefined,
      };
    });

    setQueue((prev) => [...prev, ...additions]);
  };

  const removeFromQueue = (id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const clearQueue = () => {
    setQueue([]);
    setBatchDone(false);
    setBatchApproveMsg(null);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (uploading) return;
    addFilesToQueue(e.dataTransfer.files);
  };

  const validQueuedCount = queue.filter((q) => q.status === "queued").length;

  const batchSummary = useMemo(() => {
    const finished = queue.filter((q) => q.status === "done" && q.invoice);
    const failedCount = queue.filter((q) => q.status === "error").length;
    const duplicatesCount = finished.filter((q) => q.invoice!.duplicate_suspected).length;
    const readyToApproveCount = finished.filter(
      (q) =>
        (q.invoice!.status === "pending_review" || q.invoice!.status === "needs_review") &&
        q.invoice!.can_approve &&
        !q.invoice!.duplicate_suspected
    ).length;
    const warningsCount = finished.filter((q) => q.invoice!.warnings.length > 0).length;

    const totalsByCurrency: Record<string, number> = {};
    for (const item of finished) {
      const inv = item.invoice!;
      const rawTotal = inv.data.total;
      if (rawTotal !== null && rawTotal !== undefined && rawTotal !== "") {
        const num = Number(rawTotal);
        if (!Number.isNaN(num)) {
          const cur = (inv.data.currency || "USD").toUpperCase();
          totalsByCurrency[cur] = (totalsByCurrency[cur] || 0) + num;
        }
      }
    }

    const totalCostDisplay =
      Object.keys(totalsByCurrency).length === 0
        ? "—"
        : Object.entries(totalsByCurrency)
            .map(([cur, sum]) => formatCurrency(sum, cur))
            .join(" + ");

    return {
      processedCount: finished.length,
      failedCount,
      duplicatesCount,
      readyToApproveCount,
      warningsCount,
      totalCostDisplay,
    };
  }, [queue]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploading || validQueuedCount === 0) return;

    setUploading(true);
    setBatchDone(false);
    setBatchApproveMsg(null);

    const targets = queue.filter((q) => q.status === "queued");
    let lastInvoice: Invoice | null = null;
    let successCount = 0;

    for (const item of targets) {
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: "processing", error: undefined } : q))
      );

      try {
        const invoice = await uploadInvoiceFile(item.file);
        lastInvoice = invoice;
        successCount += 1;
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: "done", invoice } : q
          )
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "AI extraction failed.";
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: "error", error: message } : q
          )
        );
      }
    }

    setUploading(false);
    setBatchDone(true);

    // If a single file was uploaded and succeeded, go straight to its review screen
    if (queue.length === 1 && successCount === 1 && lastInvoice) {
      navigate(`/invoices/${lastInvoice.id}`);
    }
  };

  const handleApproveAllBatch = async () => {
    if (approvingAll || batchSummary.readyToApproveCount === 0) return;
    setApprovingAll(true);
    setBatchApproveMsg(null);
    try {
      const res = await approveAllValidInvoices();
      setBatchApproveMsg(
        `Approved ${res.approved} valid invoice(s)${
          res.skipped > 0 ? ` (${res.skipped} skipped due to warnings or duplicates)` : ""
        }.`
      );
      setQueue((prev) =>
        prev.map((q) =>
          q.invoice && res.approved_ids.includes(q.invoice.id)
            ? { ...q, invoice: { ...q.invoice, status: "approved", can_approve: false } }
            : q
        )
      );
    } catch (err) {
      setBatchApproveMsg(err instanceof Error ? err.message : "Batch approval failed.");
    } finally {
      setApprovingAll(false);
    }
  };

  const completedCount = queue.filter((q) => q.status === "done").length;
  const processingItem = queue.find((q) => q.status === "processing");

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#0f2942]">
          Upload Invoices
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Upload one or multiple PDF/image files at once. Extraction, validation, duplicate detection, and overall cost summary run automatically.
        </p>
      </div>

      {/* Live Batch Summary (shown once at least 1 file is processed) */}
      {batchSummary.processedCount > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Overall Cost</span>
                <DollarSign className="h-4 w-4 text-teal-600" aria-hidden="true" />
              </div>
              <p className="mt-1.5 text-xl font-semibold text-[#0f2942] truncate" title={batchSummary.totalCostDisplay}>
                {batchSummary.totalCostDisplay}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Across {batchSummary.processedCount} processed
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Ready to Approve</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              </div>
              <p className="mt-1.5 text-xl font-semibold text-emerald-700">
                {batchSummary.readyToApproveCount}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">All checks passed</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Duplicates</span>
                <CopyCheck className="h-4 w-4 text-rose-600" aria-hidden="true" />
              </div>
              <p className="mt-1.5 text-xl font-semibold text-rose-700">
                {batchSummary.duplicatesCount}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Flagged automatically</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Needs Review</span>
                <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
              </div>
              <p className="mt-1.5 text-xl font-semibold text-amber-700">
                {batchSummary.warningsCount + batchSummary.failedCount}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Warnings or failed
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Bulk & Single Document Upload</CardTitle>
          <CardDescription>
            Supported formats: PDF (single or multi-page), PNG, JPG, JPEG, WebP up to 20 MB per file.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-all ${
                dragActive
                  ? "border-teal-500 bg-teal-50/60"
                  : "border-slate-200 bg-slate-50/50 hover:border-slate-300"
              }`}
            >
              <input
                ref={inputRef}
                id="invoice-file-input"
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                className="visually-hidden"
                disabled={uploading}
                onChange={(e) => {
                  addFilesToQueue(e.target.files);
                  e.target.value = "";
                }}
              />

              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#0f2942] to-teal-600 text-white shadow-md">
                {uploading ? (
                  <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
                ) : queue.length > 0 ? (
                  <FileCheck2 className="h-6 w-6" aria-hidden="true" />
                ) : (
                  <FileUp className="h-6 w-6" aria-hidden="true" />
                )}
              </div>

              <div className="mt-4 space-y-1">
                <p className="text-sm font-medium text-slate-800">
                  Drag and drop one or more files here
                </p>
                <p className="text-xs text-slate-500">
                  Select multiple files at once for bulk extraction, duplicate detection & cost summary
                </p>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-4"
                disabled={uploading}
                onClick={() => inputRef.current?.click()}
              >
                {queue.length > 0 ? "Add more files" : "Browse files"}
              </Button>
            </div>

            {/* Queued Files List */}
            {queue.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-600">
                  <span>
                    Selected files ({queue.length})
                    {uploading || batchDone
                      ? ` • ${completedCount} completed`
                      : ""}
                  </span>
                  {!uploading && (
                    <button
                      type="button"
                      onClick={clearQueue}
                      className="text-slate-500 hover:text-rose-600 cursor-pointer"
                    >
                      Clear all
                    </button>
                  )}
                </div>

                <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white">
                  {queue.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-slate-900">
                          {item.invoice?.data.vendor
                            ? `${item.invoice.data.vendor} (${item.file.name})`
                            : item.file.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {(item.file.size / (1024 * 1024)).toFixed(2)} MB
                          {item.invoice?.data.invoice_number && (
                            <span className="ml-2 font-mono">
                              #{item.invoice.data.invoice_number}
                            </span>
                          )}
                          {item.invoice?.data.total != null && (
                            <span className="ml-2 font-semibold text-[#0f2942]">
                              • {formatCurrency(item.invoice.data.total, item.invoice.data.currency)}
                            </span>
                          )}
                          {item.error && (
                            <span className="ml-2 text-rose-600">• {item.error}</span>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {item.status === "queued" && (
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-600">
                            Queued
                          </span>
                        )}
                        {item.status === "processing" && (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-medium text-teal-700">
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            Extracting…
                          </span>
                        )}
                        {item.status === "done" && item.invoice && (
                          <>
                            <StatusBadge status={item.invoice.status} />
                            {item.invoice.duplicate_suspected && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 border border-rose-200">
                                <CopyCheck className="h-3 w-3" aria-hidden="true" />
                                Duplicate
                              </span>
                            )}
                            <Link
                              to={`/invoices/${item.invoice.id}`}
                              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-[#0f2942] hover:bg-slate-50"
                            >
                              Review
                            </Link>
                          </>
                        )}
                        {item.status === "error" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            Failed
                          </span>
                        )}
                        {!uploading && item.status !== "processing" && (
                          <button
                            type="button"
                            onClick={() => removeFromQueue(item.id)}
                            aria-label={`Remove ${item.file.name}`}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {uploading && processingItem && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-3 rounded-xl border border-teal-200 bg-teal-50/70 p-4 text-sm text-teal-900"
              >
                <Sparkles className="h-5 w-5 shrink-0 text-teal-600 animate-pulse" aria-hidden="true" />
                <div>
                  <p className="font-medium">
                    Extracting {processingItem.file.name}…
                  </p>
                  <p className="text-xs text-teal-700">
                    Running AI OCR, financial validation, and duplicate detection.
                  </p>
                </div>
              </div>
            )}

            {batchApproveMsg && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
              >
                {batchApproveMsg}
              </div>
            )}

            {batchDone && queue.some((q) => q.status === "error") && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>
                  Some files failed validation or extraction. Review the statuses above or proceed to the dashboard.
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-3">
              <Button
                type="button"
                variant="ghost"
                disabled={uploading}
                onClick={() => navigate("/")}
              >
                {batchDone ? "Go to Dashboard" : "Cancel"}
              </Button>

              {batchDone && batchSummary.readyToApproveCount > 0 && (
                <Button
                  type="button"
                  variant="approve"
                  disabled={approvingAll}
                  onClick={handleApproveAllBatch}
                >
                  {approvingAll ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <CheckCheck className="h-4 w-4" aria-hidden="true" />
                  )}
                  Approve All Valid ({batchSummary.readyToApproveCount})
                </Button>
              )}

              <Button
                type="submit"
                variant="teal"
                size="lg"
                disabled={validQueuedCount === 0 || uploading}
              >
                {uploading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Processing ({completedCount}/{validQueuedCount + completedCount})…
                  </>
                ) : (
                  <>
                    Extract {validQueuedCount > 1 ? `All (${validQueuedCount})` : "& Review"}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
