"""Orchestration service for invoice upload, extraction, review, querying, and CSV export."""

from __future__ import annotations

import csv
import io
import json
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException, UploadFile, status
from pymongo import DESCENDING
from pymongo.collection import Collection, ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.config import Settings
from app.db import parse_object_id, utc_now
from app.models import (
    ApproveAllRequest,
    ApproveAllResponse,
    BulkUploadItemResult,
    BulkUploadResponse,
    DuplicateMatch,
    InvoiceData,
    InvoiceListResponse,
    InvoiceResponse,
    InvoiceStatus,
    ReviewAction,
    ReviewHistoryEntry,
    ReviewRequest,
    ValidationWarning,
)
from app.services.ai_extractor import ExtractionError, ModelLoadError, QwenInvoiceExtractor, ai_extractor
from app.services.currency import convert_invoice_to_usd
from app.services.duplicate import (
    find_duplicates,
    has_approved_duplicate,
    normalize_invoice_number,
    normalize_vendor,
)
from app.services.file_storage import validate_and_store_upload
from app.services.pdf_image import load_images_from_file
from app.services.validator import validate_invoice_data

logger = logging.getLogger(__name__)


def _write_invoice_json_file(doc: Dict[str, Any], settings: Settings) -> Path:
    """Persist structured invoice JSON alongside uploaded files."""
    json_dir = settings.upload_dir / "json"
    json_dir.mkdir(parents=True, exist_ok=True)
    response_obj = _doc_to_response(doc)
    json_path = json_dir / f"{response_obj.id}.json"
    json_path.write_text(
        json.dumps(response_obj.model_dump(mode="json"), indent=2),
        encoding="utf-8",
    )
    return json_path


def _doc_to_response(doc: Dict[str, Any]) -> InvoiceResponse:
    """Convert a MongoDB invoice document into an InvoiceResponse."""
    data = InvoiceData.model_validate(doc.get("data") or {})
    orig_raw = doc.get("original_extraction")
    original_extraction = (
        InvoiceData.model_validate(orig_raw) if orig_raw is not None else None
    )
    warnings = [
        ValidationWarning.model_validate(w) for w in (doc.get("warnings") or [])
    ]
    dup_matches = [
        DuplicateMatch.model_validate(m) for m in (doc.get("duplicate_matches") or [])
    ]
    history = [
        ReviewHistoryEntry.model_validate(h) for h in (doc.get("review_history") or [])
    ]

    return InvoiceResponse(
        id=str(doc["_id"]),
        status=InvoiceStatus(doc["status"]),
        filename=doc["filename"],
        content_type=doc["content_type"],
        file_size=doc["file_size"],
        file_hash=doc["file_hash"],
        page_count=doc.get("page_count", 1),
        data=data,
        original_extraction=original_extraction,
        warnings=warnings,
        can_approve=bool(doc.get("can_approve", False)),
        duplicate_suspected=bool(doc.get("duplicate_suspected", False)),
        duplicate_matches=dup_matches,
        revision=int(doc.get("revision", 0)),
        review_history=history,
        error_message=doc.get("error_message"),
        created_at=doc["created_at"],
        updated_at=doc["updated_at"],
    )


def process_invoice_upload(
    upload: UploadFile,
    collection: Collection,
    settings: Settings,
    extractor: QwenInvoiceExtractor = ai_extractor,
) -> InvoiceResponse:
    """Validate, store, extract, validate, and check duplicates for an uploaded invoice."""
    stored = validate_and_store_upload(upload, settings)
    now = utc_now()

    initial_doc: Dict[str, Any] = {
        "status": InvoiceStatus.PROCESSING.value,
        "filename": stored.original_filename,
        "stored_filename": stored.stored_filename,
        "content_type": stored.content_type,
        "file_size": stored.file_size,
        "file_hash": stored.file_hash,
        "page_count": stored.page_count,
        "data": InvoiceData().model_dump(mode="json"),
        "original_extraction": None,
        "normalized_vendor": None,
        "normalized_invoice_number": None,
        "warnings": [],
        "can_approve": False,
        "duplicate_suspected": False,
        "duplicate_matches": [],
        "revision": 0,
        "review_history": [],
        "error_message": None,
        "created_at": now,
        "updated_at": now,
    }

    insert_res = collection.insert_one(initial_doc)
    inserted_id = insert_res.inserted_id
    logger.info(
        "Stored invoice id=%s size=%d pages=%d",
        str(inserted_id),
        stored.file_size,
        stored.page_count,
    )

    try:
        images = load_images_from_file(
            stored.file_path,
            stored.content_type,
            dpi=settings.pdf_dpi,
            max_pages=settings.max_pdf_pages,
            max_image_dim=settings.max_image_dim,
        )
        extracted = extractor.extract(images, settings)
        converted_data, _converted_from = convert_invoice_to_usd(extracted)
        validation = validate_invoice_data(converted_data)

        norm_vendor = normalize_vendor(converted_data.vendor)
        norm_inv_num = normalize_invoice_number(converted_data.invoice_number)
        dup_suspected, dup_matches = find_duplicates(
            collection,
            file_hash=stored.file_hash,
            normalized_vendor=norm_vendor,
            normalized_invoice_number=norm_inv_num,
            exclude_id=inserted_id,
        )

        next_status = (
            InvoiceStatus.NEEDS_REVIEW
            if (validation.warnings or dup_suspected)
            else InvoiceStatus.PENDING_REVIEW
        )

        extracted_dict = extracted.model_dump(mode="json")
        converted_dict = converted_data.model_dump(mode="json")
        collection.update_one(
            {"_id": inserted_id},
            {
                "$set": {
                    "status": next_status.value,
                    "data": converted_dict,
                    "original_extraction": extracted_dict,
                    "normalized_vendor": norm_vendor,
                    "normalized_invoice_number": norm_inv_num,
                    "warnings": [w.model_dump(mode="json") for w in validation.warnings],
                    "can_approve": validation.can_approve,
                    "duplicate_suspected": dup_suspected,
                    "duplicate_matches": [m.model_dump(mode="json") for m in dup_matches],
                    "updated_at": utc_now(),
                }
            },
        )
        logger.info("Processed invoice id=%s status=%s", str(inserted_id), next_status.value)
    except (ModelLoadError, ExtractionError, Exception) as exc:
        logger.error(
            "Extraction failed for invoice id=%s error=%s",
            str(inserted_id),
            type(exc).__name__,
        )
        collection.update_one(
            {"_id": inserted_id},
            {
                "$set": {
                    "status": InvoiceStatus.FAILED.value,
                    "error_message": str(exc),
                    "updated_at": utc_now(),
                }
            },
        )

    doc = collection.find_one({"_id": inserted_id})
    if doc is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve stored invoice",
        )
    _write_invoice_json_file(doc, settings)
    return _doc_to_response(doc)


def process_bulk_invoice_uploads(
    uploads: List[UploadFile],
    collection: Collection,
    settings: Settings,
    extractor: QwenInvoiceExtractor = ai_extractor,
) -> BulkUploadResponse:
    """Process multiple uploaded invoices sequentially, isolating per-file validation errors."""
    if not uploads:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="At least one file must be provided",
        )

    results: List[BulkUploadItemResult] = []
    succeeded = 0
    failed = 0

    for upload in uploads:
        filename = upload.filename or "invoice"
        try:
            invoice = process_invoice_upload(
                upload=upload,
                collection=collection,
                settings=settings,
                extractor=extractor,
            )
            results.append(
                BulkUploadItemResult(
                    filename=filename,
                    success=True,
                    invoice=invoice,
                )
            )
            succeeded += 1
        except HTTPException as exc:
            results.append(
                BulkUploadItemResult(
                    filename=filename,
                    success=False,
                    error=str(exc.detail),
                )
            )
            failed += 1
        except Exception as exc:
            results.append(
                BulkUploadItemResult(
                    filename=filename,
                    success=False,
                    error=f"Unexpected error: {type(exc).__name__}",
                )
            )
            failed += 1

    return BulkUploadResponse(
        total=len(uploads),
        succeeded=succeeded,
        failed=failed,
        results=results,
    )


def list_invoices(
    collection: Collection,
    status_filter: Optional[InvoiceStatus] = None,
    duplicate_suspected: Optional[bool] = None,
    limit: int = 50,
    skip: int = 0,
) -> InvoiceListResponse:
    """List invoices with optional status/duplicate filters and pagination."""
    query: Dict[str, Any] = {}
    if status_filter is not None:
        query["status"] = status_filter.value
    if duplicate_suspected is not None:
        query["duplicate_suspected"] = duplicate_suspected

    total = collection.count_documents(query)
    cursor = (
        collection.find(query)
        .sort("created_at", DESCENDING)
        .skip(skip)
        .limit(limit)
    )
    items = [_doc_to_response(doc) for doc in cursor]
    return InvoiceListResponse(items=items, total=total, limit=limit, skip=skip)


def get_invoice_by_id(invoice_id: str, collection: Collection) -> InvoiceResponse:
    """Fetch a single invoice by ObjectId string."""
    oid = parse_object_id(invoice_id)
    doc = collection.find_one({"_id": oid})
    if doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invoice not found",
        )
    return _doc_to_response(doc)


def get_invoice_file_info(
    invoice_id: str,
    collection: Collection,
    settings: Settings,
) -> Tuple[Path, str, str]:
    """Return (file_path, content_type, original_filename) for an invoice."""
    oid = parse_object_id(invoice_id)
    doc = collection.find_one({"_id": oid})
    if doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invoice not found",
        )

    stored_filename = doc.get("stored_filename")
    if not stored_filename:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Original file metadata not found",
        )

    file_path = settings.upload_dir / stored_filename
    if not file_path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Stored invoice file is missing on disk",
        )

    return file_path, doc["content_type"], doc["filename"]


def review_invoice(
    invoice_id: str,
    req: ReviewRequest,
    collection: Collection,
    settings: Optional[Settings] = None,
) -> InvoiceResponse:
    """Apply clerk edits, revalidate, check duplicates, and save/approve/reject."""
    oid = parse_object_id(invoice_id)
    existing = collection.find_one({"_id": oid})
    if existing is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invoice not found",
        )

    if int(existing.get("revision", 0)) != req.revision:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Revision mismatch: invoice was modified concurrently. Please refresh.",
        )

    merged_payload: Dict[str, Any] = dict(existing.get("data") or {})
    if req.data:
        merged_payload.update(req.data)

    try:
        updated_data = InvoiceData.model_validate(merged_payload)
        updated_data, _converted_from = convert_invoice_to_usd(updated_data)
    except Exception as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Invalid invoice data: {exc}",
        ) from exc

    validation = validate_invoice_data(updated_data)
    norm_vendor = normalize_vendor(updated_data.vendor)
    norm_inv_num = normalize_invoice_number(updated_data.invoice_number)
    dup_suspected, dup_matches = find_duplicates(
        collection,
        file_hash=existing["file_hash"],
        normalized_vendor=norm_vendor,
        normalized_invoice_number=norm_inv_num,
        exclude_id=oid,
    )

    if req.action == ReviewAction.APPROVE:
        if not validation.can_approve:
            raise HTTPException(
                status_code=422,
                detail={
                    "message": "Cannot approve invoice while required fields or totals are invalid.",
                    "warnings": [w.model_dump(mode="json") for w in validation.warnings],
                },
            )
        if has_approved_duplicate(collection, norm_vendor, norm_inv_num, exclude_id=oid):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot approve: an approved invoice with the same vendor and invoice number already exists.",
            )
        next_status = InvoiceStatus.APPROVED
    elif req.action == ReviewAction.REJECT:
        next_status = InvoiceStatus.REJECTED
    else:
        next_status = (
            InvoiceStatus.NEEDS_REVIEW
            if (validation.warnings or dup_suspected)
            else InvoiceStatus.PENDING_REVIEW
        )

    now = utc_now()
    history_entry = ReviewHistoryEntry(
        revision=req.revision + 1,
        action=req.action,
        clerk=req.clerk.strip(),
        notes=req.notes.strip(),
        timestamp=now,
        warnings_count=len(validation.warnings),
    )

    try:
        updated_doc = collection.find_one_and_update(
            {"_id": oid, "revision": req.revision},
            {
                "$set": {
                    "status": next_status.value,
                    "data": updated_data.model_dump(mode="json"),
                    "normalized_vendor": norm_vendor,
                    "normalized_invoice_number": norm_inv_num,
                    "warnings": [w.model_dump(mode="json") for w in validation.warnings],
                    "can_approve": validation.can_approve,
                    "duplicate_suspected": dup_suspected,
                    "duplicate_matches": [m.model_dump(mode="json") for m in dup_matches],
                    "error_message": None,
                    "updated_at": now,
                },
                "$inc": {"revision": 1},
                "$push": {"review_history": history_entry.model_dump(mode="json")},
            },
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Concurrent approval conflict: an approved duplicate invoice already exists.",
        ) from exc

    if updated_doc is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Concurrent modification detected. Please refresh and retry.",
        )

    logger.info(
        "Reviewed invoice id=%s action=%s status=%s revision=%d",
        invoice_id,
        req.action.value,
        next_status.value,
        updated_doc["revision"],
    )
    if settings is not None:
        _write_invoice_json_file(updated_doc, settings)
    return _doc_to_response(updated_doc)


def _csv_safe(value: Any) -> str:
    """Format a value for CSV and neutralize spreadsheet formula injection."""
    if value is None:
        return ""
    text = str(value)
    if text and text[0] in ("=", "+", "-", "@"):
        return f"'{text}"
    return text


def export_invoices_csv(
    collection: Collection,
    status_filter: Optional[InvoiceStatus] = None,
) -> str:
    """Export invoices (optionally filtered by status) as a CSV string."""
    query: Dict[str, Any] = {}
    if status_filter is not None:
        query["status"] = status_filter.value

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "id",
            "status",
            "vendor",
            "invoice_number",
            "invoice_date",
            "due_date",
            "currency",
            "subtotal",
            "tax",
            "discount",
            "total",
            "line_items_count",
            "duplicate_suspected",
            "warnings_count",
            "revision",
            "filename",
            "created_at",
            "updated_at",
        ]
    )

    for doc in collection.find(query).sort("created_at", DESCENDING):
        data = doc.get("data") or {}
        writer.writerow(
            [
                str(doc["_id"]),
                doc.get("status", ""),
                _csv_safe(data.get("vendor")),
                _csv_safe(data.get("invoice_number")),
                _csv_safe(data.get("invoice_date")),
                _csv_safe(data.get("due_date")),
                _csv_safe(data.get("currency")),
                _csv_safe(data.get("subtotal")),
                _csv_safe(data.get("tax")),
                _csv_safe(data.get("discount")),
                _csv_safe(data.get("total")),
                len(data.get("line_items") or []),
                bool(doc.get("duplicate_suspected", False)),
                len(doc.get("warnings") or []),
                int(doc.get("revision", 0)),
                _csv_safe(doc.get("filename")),
                doc["created_at"].isoformat() if doc.get("created_at") else "",
                doc["updated_at"].isoformat() if doc.get("updated_at") else "",
            ]
        )

    return buf.getvalue()


def export_invoices_json(
    collection: Collection,
    status_filter: Optional[InvoiceStatus] = None,
) -> str:
    """Export invoices (optionally filtered by status) as a formatted JSON string."""
    query: Dict[str, Any] = {}
    if status_filter is not None:
        query["status"] = status_filter.value
    items = [
        _doc_to_response(doc).model_dump(mode="json")
        for doc in collection.find(query).sort("created_at", DESCENDING)
    ]
    return json.dumps(items, indent=2)


def approve_all_valid_invoices(
    req: ApproveAllRequest,
    collection: Collection,
    settings: Optional[Settings] = None,
) -> ApproveAllResponse:
    """Approve all pending/needs_review invoices that pass validation and duplicate checks."""
    candidates = [
        doc
        for doc in collection.find({})
        if doc.get("status") in (InvoiceStatus.PENDING_REVIEW.value, InvoiceStatus.NEEDS_REVIEW.value)
    ]

    approved_ids: List[str] = []
    skipped_reasons: List[Dict[str, str]] = []

    for doc in candidates:
        inv_id = str(doc["_id"])
        try:
            review_invoice(
                invoice_id=inv_id,
                req=ReviewRequest(
                    data={},
                    action=ReviewAction.APPROVE,
                    revision=int(doc.get("revision", 0)),
                    clerk=req.clerk,
                    notes=req.notes,
                ),
                collection=collection,
                settings=settings,
            )
            approved_ids.append(inv_id)
        except HTTPException as exc:
            detail = exc.detail
            reason = (
                detail.get("message")
                if isinstance(detail, dict) and "message" in detail
                else str(detail)
            )
            skipped_reasons.append({"id": inv_id, "reason": reason})

    return ApproveAllResponse(
        eligible=len(candidates),
        approved=len(approved_ids),
        skipped=len(skipped_reasons),
        approved_ids=approved_ids,
        skipped_reasons=skipped_reasons,
    )
