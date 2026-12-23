# AI Invoice Processing System

A local council-clerk prototype for extracting invoice fields, reviewing source documents, validating amounts, detecting duplicates and exporting approved records. It does not execute payments.

## Architecture

- React, TypeScript and Vite provide the upload, review, history and analytics screens.
- FastAPI validates uploads and orchestrates extraction and review.
- Qwen vision-language inference extracts structured fields. The default model is `Qwen/Qwen3-VL-2B-Instruct`; configure `MODEL_ID` to use a compatible MLX model on Apple Silicon.
- PyMuPDF and Pillow render PDFs and images. Python Decimal performs financial checks.
- MongoDB stores invoice records and review snapshots. Original files and JSON copies are stored under the configured upload directory.

## Setup

Install Python 3.10+, Node.js 20+ and MongoDB, or configure an Atlas connection. MongoDB Compass is an optional GUI.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Set MONGODB_URI and MODEL_ID as needed in .env
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

The model downloads on first use and may need substantial memory. `DEVICE_PREFERENCE=auto` selects CUDA when available and otherwise CPU for Transformers. To use MLX, install on Apple Silicon and set MODEL_ID to a compatible MLX repository. MLX support depends on the installed mlx-vlm version. Test inference on your hardware.

In another terminal:

```bash
cd frontend
npm ci
cp .env.example .env
npm run dev
```

Open http://localhost:5173. Set VITE_API_URL in frontend/.env if needed. API documentation is at http://localhost:8000/docs.

## Workflow

1. Upload one or more PDFs or images. Each file is processed separately and sequentially.
2. The model extracts vendor, invoice number, dates, currency, line items and totals. Its output can be wrong or incomplete.
3. The backend checks required fields, dates, supported currencies, line-item arithmetic and totals. Original currencies and amounts are retained.
4. The clerk compares the original with the extracted values, corrects errors and saves or explicitly approves or rejects each invoice.
5. Approved duplicate vendor/number pairs and exact file hashes are blocked with MongoDB unique partial indexes. Reviews use revision checks and retain before/after snapshots.
6. Export approved records from History as CSV or JSON.

## Limits and assumptions

- One invoice per file, with configurable file size and page limits. Over-limit PDFs are rejected in full.
- Missing line items or subtotal block approval. Tax and discount are optional and treated as zero for arithmetic when absent. Confirm these rules with the council.
- Ambiguous numeric dates require clerk correction to ISO format.
- Duplicate matching uses normalized vendor and invoice number or an exact file hash. Similar scans and renamed suppliers may evade matching.
- Index creation is mandatory at startup. Resolve existing duplicate approved records before starting if index creation fails.
- Legacy records may have been converted to USD using fixed rates. Reconcile them against the original invoice before approval; do not assume converted amounts are payable. The application does not retroactively convert historical records.
- Local prototype only. Clerk names are self-reported, and files are not protected by authentication. Add access controls, private storage, retention policies, backups and monitoring before handling real council data.
- Inference is synchronous. Large workloads need background jobs and durable shared storage.

## API

- GET /health
- POST /invoices (multipart field file)
- POST /invoices/bulk (multipart field files)
- GET /invoices with status, duplicate_suspected, limit and skip filters
- GET /invoices/{id}, /invoices/{id}/file and /invoices/{id}/json
- PATCH /invoices/{id}/review with data, action, revision, clerk and notes
- GET /invoices/export/csv or /invoices/export/json with optional status=approved

## Verification

```bash
python -m pytest -q
cd frontend && npm run build
```

Automated API tests use a fake collection and extractor. Live MongoDB index behavior and actual model inference require separate verification on the deployment machine. See [verification log](docs/VERIFICATION_LOG.md) and [questions and assumptions](docs/QUESTIONS_AND_ASSUMPTIONS.md).
