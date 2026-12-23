# Questions & Assumptions — AI Invoice Processing System

## 1. Key Design Decisions & Assumptions

1. **No Login / Registration (Local Council Prototype)**:
   - Clerks enter their name on the review screen (`clerk` field) to attribute edits, approvals, and rejections in the immutable `review_history` audit trail.
   - Assumption: In production, this would sit behind municipal SSO / OIDC and map `clerk` from the authenticated user's claims.

2. **Small & Fast Local VLM (`Qwen/Qwen3-VL-2B-Instruct`)**:
   - Switched from the 4B variant to `Qwen/Qwen3-VL-2B-Instruct` (~4.2 GB in `float16`) so the model fits comfortably in 16 GB Apple Silicon / consumer GPU memory alongside MongoDB, Compass, and the React frontend without SSD swap thrashing.
   - PDF pages are rendered at `110 DPI` and capped at `1024px` max dimension, with `min_pixels`/`max_pixels` bounded in `AutoProcessor` to keep inference latency predictable.

3. **Separation of AI Extraction & Deterministic Validation**:
   - **AI (`Qwen3-VL-2B-Instruct`)** is strictly responsible for reading visual layout and returning structured JSON (`null` for unreadable or missing fields; no fabricated confidence scores).
   - **Python (`Decimal` in `app/services/validator.py`)** performs all financial math (`quantity × unit_price == amount`, `sum(line_items) == subtotal`, `subtotal + tax - discount == total`), required-field checks, ISO date validation, and ISO 4217 currency checks.

4. **Duplicate Detection & Concurrency Safety**:
   - Uploads are hashed with SHA-256 (`file_hash`) to catch exact re-uploads, and `(vendor, invoice_number)` are normalized to catch metadata duplicates even across re-scans.
   - A MongoDB unique partial index (`uniq_approved_vendor_invoice`) enforces at the database level that two `approved` invoices cannot share the same normalized vendor and invoice number, even under concurrent approval requests.
   - Optimistic concurrency (`revision` integer) prevents two clerks from silently overwriting each other's edits (`409 Conflict` on stale revision).

5. **Human-in-the-Loop Approval**:
   - No automatic payments are executed.
   - Invoices with validation errors or suspected duplicates are automatically placed in `needs_review` and **cannot** be approved until corrected or resolved.

---

## 2. Honest Explanation of AI Usage & Extraction Errors

- **Where AI Helps**: Vision-language extraction handles varied supplier layouts, multi-page PDFs, and scanned images without brittle per-vendor regex templates.
- **Known Limitations & Error Modes**:
  1. **Low-resolution or skewed scans**: Blurry thermal receipts, handwritten annotations, or rotated scans can cause `null` fields or misread digits (e.g., `8` vs `3`, `0` vs `O`).
  2. **Complex multi-column tables**: Invoices with merged cells, discounts embedded inside line descriptions, or tax-inclusive line prices can cause line-item math warnings (`LINE_ITEM_MATH_MISMATCH` or `TOTAL_MISMATCH`).
  3. **Non-ISO date formats**: Dates like `03/04/2026` are ambiguous (DD/MM vs MM/DD); if the model outputs a non-ISO string, the deterministic validator flags `INVALID_INVOICE_DATE` for the clerk to confirm against the side-by-side original document.
  4. **JSON formatting edge cases**: Occasionally a small VLM wraps JSON in markdown fences or emits trailing text; `ai_extractor.py` strips fences and validates strictly with Pydantic, marking the invoice `failed` (with manual edit fallback in the UI) rather than silently saving corrupt data.
