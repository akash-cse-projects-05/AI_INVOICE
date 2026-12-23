"""Pydantic schemas for invoice extraction, validation, review, and API responses."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from enum import Enum
import re
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_serializer, field_validator


class InvoiceStatus(str, Enum):
    """Lifecycle states for an uploaded invoice."""

    PROCESSING = "processing"
    PENDING_REVIEW = "pending_review"
    NEEDS_REVIEW = "needs_review"
    APPROVED = "approved"
    REJECTED = "rejected"
    FAILED = "failed"


class ReviewAction(str, Enum):
    """Actions a clerk can perform during invoice review."""

    SAVE = "save"
    APPROVE = "approve"
    REJECT = "reject"


def _parse_optional_decimal(value: Any) -> Optional[Decimal]:
    """Parse numeric or currency-formatted strings into Decimal, or None if empty."""
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("Boolean is not a valid monetary or quantity value")
    if isinstance(value, Decimal):
        if value.is_nan() or value.is_infinite():
            raise ValueError("Non-finite decimal value is not allowed")
        return value
    if isinstance(value, (int, float)):
        try:
            d = Decimal(str(value))
            if d.is_nan() or d.is_infinite():
                raise ValueError("Non-finite numeric value is not allowed")
            return d
        except InvalidOperation as exc:
            raise ValueError("Invalid numeric value") from exc
    if isinstance(value, str):
        cleaned = value.strip()
        if not cleaned or cleaned.lower() in {"null", "none", "n/a", "na", "-"}:
            return None
        # Strip common currency symbols and thousands separators
        cleaned = re.sub(r"[$€£¥₹,\s]", "", cleaned)
        try:
            d = Decimal(cleaned)
            if d.is_nan() or d.is_infinite():
                raise ValueError("Non-finite numeric value is not allowed")
            return d
        except InvalidOperation as exc:
            raise ValueError(f"Invalid numeric string: {value!r}") from exc
    raise ValueError(f"Unsupported numeric type: {type(value).__name__}")


def _clean_optional_str(value: Any) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    if not text or text.lower() in {"null", "none"}:
        return None
    return text


class LineItem(BaseModel):
    """Single invoice line item."""

    model_config = ConfigDict(str_strip_whitespace=True)

    description: Optional[str] = None
    quantity: Optional[Decimal] = None
    unit_price: Optional[Decimal] = None
    amount: Optional[Decimal] = None

    @field_validator("description", mode="before")
    @classmethod
    def _clean_desc(cls, v: Any) -> Optional[str]:
        return _clean_optional_str(v)

    @field_validator("quantity", "unit_price", "amount", mode="before")
    @classmethod
    def _parse_dec(cls, v: Any) -> Optional[Decimal]:
        return _parse_optional_decimal(v)

    @field_serializer("quantity", "unit_price", "amount")
    def _serialize_dec(self, v: Optional[Decimal]) -> Optional[str]:
        return format(v, "f") if v is not None else None


class InvoiceData(BaseModel):
    """Structured invoice payload extracted by AI or edited by a clerk."""

    model_config = ConfigDict(str_strip_whitespace=True)

    vendor: Optional[str] = None
    invoice_number: Optional[str] = None
    invoice_date: Optional[str] = None
    due_date: Optional[str] = None
    currency: Optional[str] = None
    line_items: List[LineItem] = Field(default_factory=list)
    subtotal: Optional[Decimal] = None
    tax: Optional[Decimal] = None
    discount: Optional[Decimal] = None
    total: Optional[Decimal] = None

    @field_validator(
        "vendor", "invoice_number", "invoice_date", "due_date", "currency",
        mode="before",
    )
    @classmethod
    def _clean_str_fields(cls, v: Any) -> Optional[str]:
        return _clean_optional_str(v)

    @field_validator("currency", mode="after")
    @classmethod
    def _upper_currency(cls, v: Optional[str]) -> Optional[str]:
        return v.upper() if v else None

    @field_validator("invoice_date", "due_date", mode="after")
    @classmethod
    def _normalize_date_str(cls, v: Optional[str]) -> Optional[str]:
        if not v:
            return None
        cleaned = re.sub(r"\s+", " ", v.strip())
        for fmt in (
            "%Y-%m-%d",
            "%Y/%m/%d",
            "%m/%d/%Y",
            "%d/%m/%Y",
            "%m-%d-%Y",
            "%d-%m-%Y",
            "%b %d, %Y",
            "%B %d, %Y",
            "%d %b %Y",
            "%d %B %Y",
            "%d-%b-%Y",
            "%d-%B-%Y",
        ):
            try:
                return datetime.strptime(cleaned, fmt).date().isoformat()
            except ValueError:
                continue
        return v

    @field_validator("line_items", mode="before")
    @classmethod
    def _default_line_items(cls, v: Any) -> Any:
        return [] if v is None else v

    @field_validator("subtotal", "tax", "discount", "total", mode="before")
    @classmethod
    def _parse_dec(cls, v: Any) -> Optional[Decimal]:
        return _parse_optional_decimal(v)

    @field_serializer("subtotal", "tax", "discount", "total")
    def _serialize_dec(self, v: Optional[Decimal]) -> Optional[str]:
        return format(v, "f") if v is not None else None


class ValidationWarning(BaseModel):
    """Deterministic validation finding surfaced to the clerk and frontend."""

    code: str
    field: Optional[str] = None
    message: str
    severity: Literal["error", "warning"]


class ValidationResult(BaseModel):
    """Aggregate result of deterministic invoice validation."""

    is_valid: bool
    can_approve: bool
    warnings: List[ValidationWarning] = Field(default_factory=list)


class DuplicateMatch(BaseModel):
    """Details of a suspected duplicate invoice."""

    invoice_id: str
    status: str
    match_type: Literal["file_hash", "vendor_and_invoice_number"]
    vendor: Optional[str] = None
    invoice_number: Optional[str] = None


class ReviewHistoryEntry(BaseModel):
    """Audit trail entry for a clerk review action."""

    revision: int
    action: ReviewAction
    clerk: str
    notes: str = ""
    timestamp: datetime
    warnings_count: int = 0


class ReviewRequest(BaseModel):
    """Request body for PATCH /invoices/{id}/review."""

    data: Dict[str, Any] = Field(default_factory=dict)
    action: ReviewAction
    revision: int = Field(ge=0)
    clerk: str = Field(min_length=1, max_length=120)
    notes: str = Field(default="", max_length=2000)


class InvoiceResponse(BaseModel):
    """Standardized invoice resource returned by REST endpoints."""

    id: str
    status: InvoiceStatus
    filename: str
    content_type: str
    file_size: int
    file_hash: str
    page_count: int
    data: InvoiceData
    original_extraction: Optional[InvoiceData] = None
    warnings: List[ValidationWarning] = Field(default_factory=list)
    can_approve: bool = False
    duplicate_suspected: bool = False
    duplicate_matches: List[DuplicateMatch] = Field(default_factory=list)
    revision: int = 0
    review_history: List[ReviewHistoryEntry] = Field(default_factory=list)
    error_message: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class InvoiceListResponse(BaseModel):
    """Paginated list response for GET /invoices."""

    items: List[InvoiceResponse]
    total: int
    limit: int
    skip: int


class HealthResponse(BaseModel):
    """Response schema for GET /health."""

    status: str
    database: str
    model_id: str
    model_loaded: bool
    upload_dir_ready: bool


class BulkUploadItemResult(BaseModel):
    """Per-file outcome in a bulk invoice upload."""

    filename: str
    success: bool
    invoice: Optional[InvoiceResponse] = None
    error: Optional[str] = None


class BulkUploadResponse(BaseModel):
    """Response schema for POST /invoices/bulk."""

    total: int
    succeeded: int
    failed: int
    results: List[BulkUploadItemResult]


class ApproveAllRequest(BaseModel):
    """Request body for POST /invoices/approve-all."""

    clerk: str = Field(default="Demo Clerk", min_length=1, max_length=120)
    notes: str = Field(default="Batch approved valid invoices", max_length=2000)


class ApproveAllResponse(BaseModel):
    """Response schema for POST /invoices/approve-all."""

    eligible: int
    approved: int
    skipped: int
    approved_ids: List[str]
    skipped_reasons: List[Dict[str, str]]
