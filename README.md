# AI Invoice Processing System

Full-stack web application for council clerks to upload single or bulk supplier invoices (PDFs and scans), extract structured fields with Vision-Language AI, validate calculations deterministically, detect duplicates, review/correct fields side-by-side, approve or reject invoices, and export approved records.

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons |
| **Backend** | Python 3.9+, FastAPI, Pydantic v2 |
| **Database** | MongoDB + PyMongo (MongoDB Compass GUI supported) |
| **PDF / Image** | PyMuPDF (`fitz`), Pillow |
| **AI / OCR** | `mlx-community/Qwen2.5-VL-3B-Instruct-4bit` via `mlx-vlm` (Apple Silicon GPU) with `transformers` fallback |

---

## End-to-End Workflow

```text
Upload Invoices (Single or Bulk)
      ↓
AI Reads PDF / Image (PyMuPDF + MLX-VLM / Transformers)
      ↓
Extract Invoice Fields (Original AI Snapshot preserved read-only)
      ↓
Normalize Dates (YYYY-MM-DD) & Convert Foreign Currencies → USD
      ↓
Validate Calculations (Decimal math, required fields, dates, currency)
      ↓
Check Duplicates (SHA-256 file hash + normalized vendor & invoice #)
      ↓
Review Dashboard (Original AI Read-Only | Review & Edit | History)
      ↓
Clerk Corrects Errors & Adds Comments → Approve / Reject / Approve All Valid
      ↓
Save to MongoDB & JSON (`uploads/json/{id}.json`)
      ↓
Export Approved Data (CSV / JSON)
```

---

## Core Features

1. **Single & Bulk Upload (`POST /invoices`, `POST /invoices/bulk`)**:
   - Drag-and-drop or select PDFs (single/multi-page), PNG, JPG, JPEG, and WebP up to 20 MB.
   - Validates extensions, magic bytes, and file integrity; computes SHA-256 `file_hash`; stores originals with UUID filenames.
   - Live batch summary shows **Overall Cost**, **Ready to Approve**, **Duplicates**, and **Needs Review** counts.
2. **AI Extraction**:
   - Lazy-loads the VLM singleton on first extraction (never during API startup).
   - Preserves `original_extraction` as a **read-only snapshot** separate from clerk-edited `data`.
   - Never invents missing fields (`null` for unreadable values) and never logs confidential invoice contents.
3. **Deterministic Validation & USD Conversion**:
   - Normalizes common date formats (`04/13/2013`, `May 1, 2013`, etc.) to `YYYY-MM-DD`.
   - Converts supported non-USD currencies (e.g., `EUR → USD`) using `Decimal` arithmetic.
   - Validates required fields, `quantity × unit_price == amount`, `sum(line_items) == subtotal`, and `subtotal + tax - discount == total`.
4. **Duplicate Detection & Concurrency**:
   - Flags identical `file_hash` and normalized `(vendor, invoice_number)` matches.
   - Enforces a MongoDB unique partial index (`uniq_approved_vendor_invoice`) to block duplicate approved invoices atomically.
   - Enforces optimistic concurrency via `revision` (`409 Conflict` on stale updates).
5. **Clerk Review, Analytics & Export**:
   - **Dashboard (`/`)**: KPI cards, search & status filters, and **Approve All Valid** batch action (`POST /invoices/approve-all`).
   - **Review (`/invoices/:id`)**: Side-by-side inline PDF/image preview + segmented tabs (**Original AI (Read-Only)**, **Review & Edit** with **Auto-calculate**, and **History**), with validation/duplicate alerts positioned directly above the **Reject / Save Corrections / Approve Invoice** buttons.
   - **Analytics (`/analytics`)**: Approved spend, pending exposure, duplicate savings, status breakdown, top suppliers, warning trends, complete clerk review history, and full extracted invoice table.
   - **History (`/history`)**: Search, filter, and export approved records as **CSV** (`GET /invoices/export/csv?status=approved`) or **JSON** (`GET /invoices/export/json?status=approved`).

---

## Quick Start (Local Development)

### 1. Start MongoDB
```bash
mongod --config /opt/homebrew/etc/mongod.conf
```
Connect **MongoDB Compass** to `mongodb://localhost:27017` and open the `ai_invoice_db` database.

### 2. Backend Setup
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```
Start the FastAPI server (without `--reload` for stable local VLM memory):
```bash
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
```

### 3. Frontend Setup
```bash
cd frontend
npm install
npm run dev
```
Open **`http://localhost:5173`** in your browser. *(Optional: set `VITE_API_URL` in `frontend/.env`; defaults to `http://localhost:8000`.)*

---

## API Endpoints

- `GET /health` — Backend, MongoDB, model, and upload directory status.
- `POST /invoices` — Upload a single invoice (`multipart/form-data`, field `file`).
- `POST /invoices/bulk` — Upload multiple invoices (`multipart/form-data`, field `files`).
- `POST /invoices/approve-all` — Batch-approve all valid, non-duplicate pending invoices.
- `GET /invoices` — List invoices (optional `?status=`, `?duplicate_suspected=`, `?limit=`, `?skip=`).
- `GET /invoices/{id}` — Retrieve single invoice details.
- `GET /invoices/{id}/file` — Serve original PDF/image inline (`?download=true` for attachment).
- `GET /invoices/{id}/json` — Download structured JSON for a single invoice.
- `PATCH /invoices/{id}/review` — Submit clerk edits and `save` / `approve` / `reject` action with `revision`.
- `GET /invoices/export/csv` — Export invoices to CSV (optional `?status=`).
- `GET /invoices/export/json` — Export invoices to JSON (optional `?status=`).

---

## Testing & Verification

### Automated Tests
```bash
.venv/bin/pytest -v
```
- **27/27 tests pass** covering validation, `Decimal` math, date normalization, EUR-to-USD conversion, file validation (PDF/PNG/JPG/WebP, 20 MB limit, corrupted files), duplicate detection, optimistic concurrency, bulk upload, batch approval, and CSV/JSON exports.
- Frontend typecheck & production build:
  ```bash
  cd frontend && npm run build
  ```

### Additional Documentation
- [docs/QUESTIONS_AND_ASSUMPTIONS.md](file:///Users/akashd/Documents/test/AI-INVOICE/docs/QUESTIONS_AND_ASSUMPTIONS.md) — Architecture decisions, assumptions, and honest AI error analysis.
- [docs/VERIFICATION_LOG.md](file:///Users/akashd/Documents/test/AI-INVOICE/docs/VERIFICATION_LOG.md) — Invoice verification log (including live `Voxel51` OCR test results).
