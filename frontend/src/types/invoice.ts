export type InvoiceStatus =
  | "processing"
  | "pending_review"
  | "needs_review"
  | "approved"
  | "rejected"
  | "failed";

export type ReviewAction = "save" | "approve" | "reject";

export interface LineItem {
  description: string | null;
  quantity: string | number | null;
  unit_price: string | number | null;
  amount: string | number | null;
}

export interface InvoiceData {
  vendor: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  currency: string | null;
  line_items: LineItem[];
  subtotal: string | number | null;
  tax: string | number | null;
  discount: string | number | null;
  total: string | number | null;
}

export interface ValidationWarning {
  code: string;
  field: string | null;
  message: string;
  severity: "error" | "warning";
}

export interface DuplicateMatch {
  invoice_id: string;
  status: string;
  match_type: "file_hash" | "vendor_and_invoice_number";
  vendor: string | null;
  invoice_number: string | null;
}

export interface ReviewHistoryEntry {
  revision: number;
  action: ReviewAction;
  clerk: string;
  notes: string;
  timestamp: string;
  warnings_count: number;
}

export interface Invoice {
  id: string;
  status: InvoiceStatus;
  filename: string;
  content_type: string;
  file_size: number;
  file_hash: string;
  page_count: number;
  data: InvoiceData;
  original_extraction: InvoiceData | null;
  warnings: ValidationWarning[];
  can_approve: boolean;
  duplicate_suspected: boolean;
  duplicate_matches: DuplicateMatch[];
  revision: number;
  review_history: ReviewHistoryEntry[];
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface InvoiceListResponse {
  items: Invoice[];
  total: number;
  limit: number;
  skip: number;
}

export interface HealthResponse {
  status: string;
  database: string;
  model_id: string;
  model_loaded: boolean;
  upload_dir_ready: boolean;
}

export interface ReviewRequest {
  data: Partial<InvoiceData>;
  action: ReviewAction;
  revision: number;
  clerk: string;
  notes: string;
}

export interface BulkUploadItemResult {
  filename: string;
  success: boolean;
  invoice: Invoice | null;
  error: string | null;
}

export interface BulkUploadResponse {
  total: number;
  succeeded: number;
  failed: number;
  results: BulkUploadItemResult[];
}

export interface ApproveAllResponse {
  eligible: number;
  approved: number;
  skipped: number;
  approved_ids: string[];
  skipped_reasons: Array<{ id: string; reason: string }>;
}
