# AI Invoice Processing System: <Your Name>

## The problem, in my words
A city council's accounts payable team receives hundreds of supplier invoices every week as PDFs and scanned images. Clerks manually retype vendor names, invoice numbers, dates, line items, and totals into the payment system, which is slow, error-prone, and recently led to a duplicate payment. They need a lightweight web application that uses AI to extract structured invoice data, deterministically flags missing fields, calculation mismatches, and duplicate invoices, and gives clerks a clear side-by-side review screen to verify, correct, and approve or reject invoices before payment.

---

## Questions I asked (and the answers), and questions I'd still ask

### Questions & Answers Established
1. **Should the system execute payments automatically?**
   - *Answer*: No. A human clerk must always make the final approval or rejection decision.
2. **Do we need user login/registration for this prototype?**
   - *Answer*: No login/registration for the local prototype; clerks enter their name on review so every action is attributed in the audit trail.
3. **Should we run a small, fast local AI model without external paid APIs?**
   - *Answer*: Yes. We run `mlx-community/Qwen2.5-VL-3B-Instruct-4bit` locally on Apple Silicon GPU via `mlx-vlm` (with `transformers` fallback on non-Apple hardware).
4. **How should foreign currencies (e.g., `EUR`) be handled?**
   - *Answer*: Preserve the original AI extraction as a read-only snapshot, and deterministically convert supported foreign currencies to `USD` (`$`) for review, validation, and reporting.

### Questions I would still ask the council
1. **What ERP / payment system format do you import into?** (e.g., exact CSV column names, SAP/Oracle/Workday JSON schema, or webhook integration).
2. **How are duplicate invoices defined across fiscal years?** (Can a supplier reuse an invoice number in a different year, or is `(vendor, invoice_number)` globally unique?)
3. **Which fields are strictly mandatory vs. optional for small-value receipts?** (e.g., PO number, tax ID, or line-item breakdown on utility bills).
4. **What are your data retention and access-control policies?** (SSO/OIDC roles for clerks vs. approvers, and retention period for original PDFs).
5. **What is your FX rate source of truth?** (Daily treasury spot rate API vs. invoice-date ECB/Fed rate for foreign-currency invoices).

---

## Assumptions I made
- **Clerk Attribution**: Without SSO, clerks self-identify via the `Clerk Name` field, which is recorded in `review_history` with UTC timestamps and optimistic concurrency (`revision`).
- **Deterministic Validation Over AI Confidence**: Small VLMs do not produce calibrated confidence scores; rather than fabricating scores, all trust signals come from deterministic `Decimal` math checks, ISO date/currency checks, and MongoDB duplicate checks.
- **Duplicate Definition**: Both exact file re-uploads (SHA-256 `file_hash`) and normalized `(vendor, invoice_number)` matches are flagged as `duplicate_suspected`, and a MongoDB unique partial index (`uniq_approved_vendor_invoice`) prevents two `approved` invoices from sharing the same normalized vendor and invoice number even under concurrent clicks.
- **USD Standardization**: Reference spot rates in `app/services/currency.py` (e.g., `EUR → USD` at `1.08`) are used for the local prototype.
- **Local Deployment**: Designed to run locally with MongoDB + FastAPI + React/Vite (or deployed via Render/Railway + Vercel + MongoDB Atlas).

---

## What I built and how to run it
See [README.md](README.md) for full setup, API endpoints, and architecture:
- **Backend (`app/`)**: FastAPI, PyMongo (MongoDB), PyMuPDF + Pillow, `mlx-vlm` / `transformers`, `Decimal` validator, and JSON/CSV exporters.
- **Frontend (`frontend/`)**: React + TypeScript + Tailwind CSS dashboard with:
  - **Dashboard (`/`)**: KPI cards (Total, Overall Cost, Pending, Approved, Duplicates/Flagged), search/filters, and **Approve All Valid**.
  - **Upload (`/upload`)**: Single & bulk drag-and-drop (PDF, PNG, JPG, JPEG, WebP up to 20 MB) with live batch cost & duplicate summary.
  - **Review (`/invoices/:id`)**: Inline PDF/image preview alongside **Original AI (Read-Only)**, **Review & Edit** (with date pickers, currency select, **Auto-calculate**, clerk comments), and **History** tabs, with validation/duplicate alerts directly above **Reject / Save Corrections / Approve Invoice**.
  - **Analytics (`/analytics`)**: Spend breakdown, top suppliers, validation warning trends, complete clerk review history, and full extracted invoice table.
  - **History (`/history`)**: Search, filter, and **Export Approved CSV / JSON**.

---

## How I checked it works
1. **Automated Test Suite (`.venv/bin/pytest -v`)**: **27/27 tests passing** covering `Decimal` math validation, date normalization, EUR-to-USD conversion, file type/size/corruption rejection, duplicate detection, optimistic concurrency (`revision`), bulk upload, batch approval, and CSV/JSON exports.
2. **Frontend TypeScript & Build (`cd frontend && npm run build`)**: **0 TypeScript errors**, production bundle builds cleanly.
3. **Live Invoice Verification Log**: Tested 5+ real & synthetic invoices (including `Voxel51/high-quality-invoice-images-for-ocr` scans, a skewed/blurred messy scan, a math-error PDF, and a duplicate upload). Full results and AI error notes are in [docs/VERIFICATION_LOG.md](docs/VERIFICATION_LOG.md).

---

## How I used AI tools
- **Coding Agent (Antigravity)**: Used to scaffold the FastAPI backend, PyMongo indexes, deterministic `Decimal` validator, React/TypeScript/Tailwind UI, and pytest suite. All generated code, edge cases (such as Apple MPS 3D-RoPE corruption on Qwen3-VL, `Content-Disposition: inline` vs `attachment`, and JSON trailing-comma repair), and test results were verified by running `pytest`, `tsc -b && vite build`, and live inference scripts.
- **Runtime OCR Model (`mlx-community/Qwen2.5-VL-3B-Instruct-4bit`)**: Used strictly for visual OCR extraction into JSON—never for financial calculations, validation, or approval decisions.

---

## What I'd do next with more time
1. **Municipal SSO & RBAC**: Integrate OIDC/Entra ID so clerk identity and supervisor approval limits are enforced server-side.
2. **Live FX Rate Feed**: Fetch daily ECB/treasury exchange rates and record the exact rate + timestamp on converted invoices.
3. **Background Job Queue**: Move multi-page/bulk VLM extraction to Celery/RQ or FastAPI background workers with WebSocket/SSE progress updates.
4. **Cloud Deployment**: Deploy backend on a GPU-enabled container, frontend on Vercel/Netlify, and database on MongoDB Atlas.

---

## Demo: <link to a 3–5 minute video>
*(Add your Loom / YouTube / screen-recording link or live deployment URL here before submitting.)*
