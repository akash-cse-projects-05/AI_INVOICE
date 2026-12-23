"""Invoice upload, listing, retrieval, file download, review, and CSV export routes."""

from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, File, Query, UploadFile, status
from fastapi.responses import FileResponse, Response
from pymongo.collection import Collection

from app.config import Settings, get_settings
from app.db import db_manager
from app.models import (
    ApproveAllRequest,
    ApproveAllResponse,
    BulkUploadResponse,
    InvoiceListResponse,
    InvoiceResponse,
    InvoiceStatus,
    ReviewRequest,
)
from app.services.invoice_service import (
    approve_all_valid_invoices,
    export_invoices_csv,
    export_invoices_json,
    get_invoice_by_id,
    get_invoice_file_info,
    list_invoices,
    process_bulk_invoice_uploads,
    process_invoice_upload,
    review_invoice,
)

router = APIRouter(prefix="/invoices", tags=["Invoices"])


def get_invoice_collection() -> Collection:
    """Dependency returning the MongoDB invoices collection."""
    return db_manager.invoices


@router.post(
    "",
    response_model=InvoiceResponse,
    status_code=status.HTTP_201_CREATED,
)
def upload_invoice(
    file: UploadFile = File(...),
    settings: Settings = Depends(get_settings),
    collection: Collection = Depends(get_invoice_collection),
) -> InvoiceResponse:
    """Upload a PDF or image invoice, extract fields with Qwen3-VL, and validate."""
    return process_invoice_upload(
        upload=file,
        collection=collection,
        settings=settings,
    )


@router.post(
    "/bulk",
    response_model=BulkUploadResponse,
    status_code=status.HTTP_201_CREATED,
)
def upload_invoices_bulk(
    files: List[UploadFile] = File(...),
    settings: Settings = Depends(get_settings),
    collection: Collection = Depends(get_invoice_collection),
) -> BulkUploadResponse:
    """Upload multiple PDF or image invoices in one request and extract each sequentially."""
    return process_bulk_invoice_uploads(
        uploads=files,
        collection=collection,
        settings=settings,
    )


@router.post("/approve-all", response_model=ApproveAllResponse)
def approve_all_valid(
    payload: ApproveAllRequest = ApproveAllRequest(),
    settings: Settings = Depends(get_settings),
    collection: Collection = Depends(get_invoice_collection),
) -> ApproveAllResponse:
    """Approve all pending invoices that pass deterministic validation and duplicate checks."""
    return approve_all_valid_invoices(
        req=payload,
        collection=collection,
        settings=settings,
    )


@router.get("", response_model=InvoiceListResponse)
def get_invoices(
    status_filter: Optional[InvoiceStatus] = Query(default=None, alias="status"),
    duplicate_suspected: Optional[bool] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    skip: int = Query(default=0, ge=0),
    collection: Collection = Depends(get_invoice_collection),
) -> InvoiceListResponse:
    """List invoices with optional filtering and pagination."""
    return list_invoices(
        collection=collection,
        status_filter=status_filter,
        duplicate_suspected=duplicate_suspected,
        limit=limit,
        skip=skip,
    )


@router.get("/export/csv")
def export_csv(
    status_filter: Optional[InvoiceStatus] = Query(default=None, alias="status"),
    collection: Collection = Depends(get_invoice_collection),
) -> Response:
    """Export invoices as a downloadable CSV file."""
    csv_content = export_invoices_csv(collection=collection, status_filter=status_filter)
    return Response(
        content=csv_content,
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="invoices_export.csv"'},
    )


@router.get("/export/json")
def export_json(
    status_filter: Optional[InvoiceStatus] = Query(default=None, alias="status"),
    collection: Collection = Depends(get_invoice_collection),
) -> Response:
    """Export invoices as a downloadable JSON file."""
    json_content = export_invoices_json(collection=collection, status_filter=status_filter)
    return Response(
        content=json_content,
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="invoices_export.json"'},
    )


@router.get("/{invoice_id}", response_model=InvoiceResponse)
def get_invoice(
    invoice_id: str,
    collection: Collection = Depends(get_invoice_collection),
) -> InvoiceResponse:
    """Retrieve a single invoice by ID."""
    return get_invoice_by_id(invoice_id=invoice_id, collection=collection)


@router.get("/{invoice_id}/json")
def download_invoice_json(
    invoice_id: str,
    collection: Collection = Depends(get_invoice_collection),
) -> Response:
    """Download the structured JSON representation of a single invoice."""
    inv = get_invoice_by_id(invoice_id=invoice_id, collection=collection)
    return Response(
        content=inv.model_dump_json(indent=2),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="invoice_{inv.id}.json"'},
    )


@router.get("/{invoice_id}/file")
def download_invoice_file(
    invoice_id: str,
    download: bool = Query(default=False),
    settings: Settings = Depends(get_settings),
    collection: Collection = Depends(get_invoice_collection),
) -> FileResponse:
    """Serve the original uploaded invoice file inline by default, or as attachment when download=true."""
    file_path, content_type, original_filename = get_invoice_file_info(
        invoice_id=invoice_id,
        collection=collection,
        settings=settings,
    )
    safe_name = original_filename.replace('"', "")
    disposition = "attachment" if download else "inline"
    return FileResponse(
        path=str(file_path),
        media_type=content_type,
        headers={"Content-Disposition": f'{disposition}; filename="{safe_name}"'},
    )


@router.patch("/{invoice_id}/review", response_model=InvoiceResponse)
def submit_review(
    invoice_id: str,
    payload: ReviewRequest,
    settings: Settings = Depends(get_settings),
    collection: Collection = Depends(get_invoice_collection),
) -> InvoiceResponse:
    """Apply clerk edits, revalidate, and save, approve, or reject an invoice."""
    return review_invoice(
        invoice_id=invoice_id,
        req=payload,
        collection=collection,
        settings=settings,
    )
