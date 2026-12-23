# Verification log

## Current change verification

- Python: 37 automated tests passed with a mocked MongoDB collection and mocked inference. Covers validation, date ambiguity, file limits, duplicate blocking, review snapshots, failed bulk extraction and individual approval.
- Frontend: TypeScript and Vite production build passed.
- Live model inference and a real MongoDB server were not run during this change. Verify both on the target machine before submission.

## Historical reported invoice observations

The following entries were present in the earlier repository. They are historical claims, not independently reproduced in this change. The earlier log names MLX Qwen2.5-VL-3B; the current default is Qwen3-VL-2B. Re-run the five or more documents with the exact deployed model and record actual outputs, elapsed times and manual comparisons before presenting them as current evidence.

| # | Sample File | Document Type | Observed Runtime | Extracted Fields & What AI Got Wrong | Deterministic Validation & Duplicate Outcome | How Checked |
|---|---|---|---|---|---|---|
| 1 | `sample_invoices/voxel51_invoice_01.jpg` | High-res scanned invoice (`Voxel51` dataset) | `2.9s` load + `35.7s` inference | Extracted `invoice_number: "51109338"`, `invoice_date: "04/13/2013"`, and all 6 line items accurately (`3×209=627`, `5×37.75=188.75`, `1×400=400`, `3×464.89=1394.67`, `5×221.99=1109.95`, `5×168=840`). **Missed**: `vendor`, `currency`, `total` (`null`) and used `MM/DD/YYYY` date format. | `can_approve: false` — Flagged `MISSING_REQUIRED_FIELD` (`vendor`, `currency`, `total`) and `INVALID_INVOICE_DATE`. (Date normalizer subsequently added to convert `04/13/2013 → 2013-04-13`). | Live `ai_extractor.extract` + `validate_invoice_data` run |
| 2 | `sample_invoices/voxel51_invoice_02.jpg` | Identical duplicate of `01` (`253,703` bytes) | — | Same SHA-256 `file_hash` as `voxel51_invoice_01.jpg`. | Flagged `duplicate_suspected: true` (`match_type: "file_hash"`). MongoDB unique partial index `uniq_approved_vendor_invoice` blocks second approval with `409 Conflict`. | Verified via `find_duplicates` & `test_duplicate_file_upload_flagged_and_second_approval_blocked` |
| 3 | `sample_invoices/voxel51_invoice_03.jpg` | Scanned multi-item hardware invoice (`Voxel51`) | `37.7s` | Extracted `invoice_date: "2012-03-03"` and 6 line-item descriptions + quantities. **Missed**: `vendor`, `invoice_number`, `currency`, `unit_price`, `amount`, `subtotal`, `total` (`null`); merged two descriptions slightly (`[]`). | `can_approve: false` — Flagged `MISSING_REQUIRED_FIELD` (`vendor`, `invoice_number`, `currency`, `total`) and `LINE_ITEM_MISSING_AMOUNT`. Safely blocked from approval until clerk reviews. | Live `ai_extractor.extract` + `validate_invoice_data` run |
| 4 | `sample_invoices/messy_scan_04.jpg` | **Messy scan**: 4° rotated, Gaussian blurred (`r=1.2`), compressed (`q=45`) | `28.9s` | Extracted `invoice_number: "1284181"`, `invoice_date: "2012-03-03"`, and 5 line items with quantities, unit prices, and amounts (`4×139.95=559.8`, `3×1400=4200`, `1×217=217`, `3×159.99=479.97`, `2×390=780`). **Missed**: `vendor`, `currency`, `total` (`null`), minor OCR typos (`THREADripper`, `95.25 Floppy`), and merged first two items. | `can_approve: false` — Flagged `MISSING_REQUIRED_FIELD` (`vendor`, `currency`, `total`). Clerk must inspect side-by-side preview, fix descriptions, and click **Auto-calculate** before approval. | Live `ai_extractor.extract` + `validate_invoice_data` run |
| 5 | `sample_invoices/voxel51_invoice_05.jpg` | Scanned furniture invoice (`Voxel51`) | `23.8s` | Extracted `invoice_number: "19471831"`, `invoice_date: "2014-04-09"`, and all 3 line items with exact math (`3×645.77=1937.31`, `5×1840.1=9200.5`, `5×5908=29540`). **Missed**: `vendor`, `currency`, `total` (`null`). | `can_approve: false` — Flagged `MISSING_REQUIRED_FIELD` (`vendor`, `currency`, `total`). Clerk fills missing fields in **Review & Edit** and clicks **Auto-calculate** before approving. | Live `ai_extractor.extract` + `validate_invoice_data` run |
| 6 | `sample_invoices/math_error_05.pdf` | Synthetic PDF with wrong total (`999.00` vs `110.00`) | `21.2s` | Extracted all fields accurately (`ACME MUNICIPAL SUPPLIES`, `INV-MATH-99`, `2026-12-10`, `USD`, `2×50=100`, `subtotal=100`, `tax=10`, `total=999`). | `can_approve: false` — Flagged `TOTAL_MISMATCH` (`Total (999.0) does not match subtotal + tax - discount (110.00)`). Blocked approval until clerk corrects or rejects. | Live `ai_extractor.extract` + `validate_invoice_data` run |


## Next verification

Compare each original against extracted fields, record incorrect or missing values, and check the resulting warnings. Re-test exact duplicates after approving the first invoice. Record model ID, hardware, elapsed time and reviewer. The prior log's test count and model references describe an earlier run only.
