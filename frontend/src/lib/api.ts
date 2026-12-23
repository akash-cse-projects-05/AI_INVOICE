import type {
  ApproveAllResponse,
  BulkUploadResponse,
  HealthResponse,
  Invoice,
  InvoiceListResponse,
  InvoiceStatus,
  ReviewRequest,
} from "@/types/invoice";

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:8000"
).replace(/\/+$/, "");

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

async function parseError(res: Response): Promise<never> {
  let detail: unknown = undefined;
  let message = `Request failed (${res.status})`;
  try {
    const body = await res.json();
    detail = body?.detail ?? body;
    if (typeof body?.detail === "string") {
      message = body.detail;
    } else if (typeof body?.detail?.message === "string") {
      message = body.detail.message;
    }
  } catch {
    // Fallback to status text
    if (res.statusText) message = res.statusText;
  }
  throw new ApiError(res.status, message, detail);
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE_URL}/health`);
  if (!res.ok) return parseError(res);
  return res.json();
}

export async function fetchInvoices(params?: {
  status?: InvoiceStatus;
  duplicate_suspected?: boolean;
  limit?: number;
  skip?: number;
}): Promise<InvoiceListResponse> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.duplicate_suspected !== undefined) {
    qs.set("duplicate_suspected", String(params.duplicate_suspected));
  }
  if (params?.limit !== undefined) qs.set("limit", String(params.limit));
  if (params?.skip !== undefined) qs.set("skip", String(params.skip));

  const query = qs.toString();
  const res = await fetch(`${API_BASE_URL}/invoices${query ? `?${query}` : ""}`);
  if (!res.ok) return parseError(res);
  return res.json();
}

export async function fetchInvoiceById(id: string): Promise<Invoice> {
  const res = await fetch(`${API_BASE_URL}/invoices/${encodeURIComponent(id)}`);
  if (!res.ok) return parseError(res);
  return res.json();
}

export function getInvoiceFileUrl(id: string, download = false): string {
  const base = `${API_BASE_URL}/invoices/${encodeURIComponent(id)}/file`;
  return download ? `${base}?download=true` : base;
}

export async function uploadInvoiceFile(file: File): Promise<Invoice> {
  const formData = new FormData();
  formData.append("file", file);

  const res = await fetch(`${API_BASE_URL}/invoices`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) return parseError(res);
  return res.json();
}

export async function uploadInvoicesBulk(files: File[]): Promise<BulkUploadResponse> {
  const formData = new FormData();
  for (const file of files) {
    formData.append("files", file);
  }

  const res = await fetch(`${API_BASE_URL}/invoices/bulk`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) return parseError(res);
  return res.json();
}

export async function submitInvoiceReview(
  id: string,
  payload: ReviewRequest
): Promise<Invoice> {
  const res = await fetch(`${API_BASE_URL}/invoices/${encodeURIComponent(id)}/review`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) return parseError(res);
  return res.json();
}

export async function approveAllValidInvoices(
  clerk = "Demo Clerk",
  notes = "Batch approved valid invoices"
): Promise<ApproveAllResponse> {
  const res = await fetch(`${API_BASE_URL}/invoices/approve-all`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clerk, notes }),
  });
  if (!res.ok) return parseError(res);
  return res.json();
}

export function getApprovedCsvExportUrl(): string {
  return `${API_BASE_URL}/invoices/export/csv?status=approved`;
}

export function getApprovedJsonExportUrl(): string {
  return `${API_BASE_URL}/invoices/export/json?status=approved`;
}

export function getInvoiceJsonUrl(id: string): string {
  return `${API_BASE_URL}/invoices/${encodeURIComponent(id)}/json`;
}
