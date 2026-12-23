"""Tests for duplicate detection, approved duplicate blocking, and concurrency."""

from __future__ import annotations

from fastapi import HTTPException
import pytest

from app.models import InvoiceStatus, ReviewAction, ReviewRequest
from app.services.duplicate import (
    find_duplicates,
    has_approved_duplicate,
    normalize_invoice_number,
    normalize_vendor,
)
from app.services.invoice_service import review_invoice
from tests.conftest import InMemoryCollection


def test_normalization_helpers() -> None:
    assert normalize_vendor("  Acme, Corp.  ") == "acme corp"
    assert normalize_invoice_number(" INV - 001 ") == "inv-001"
    assert normalize_vendor("   ") is None


def test_duplicate_detection_and_approved_blocking(fake_collection: InMemoryCollection) -> None:
    doc1 = {
        "status": InvoiceStatus.APPROVED.value,
        "file_hash": "hash_1",
        "normalized_vendor": "acme corp",
        "normalized_invoice_number": "inv-100",
        "data": {"vendor": "Acme Corp", "invoice_number": "INV-100", "invoice_date": "2026-12-01", "currency": "USD", "total": "100.00"},
        "revision": 1,
    }
    res1 = fake_collection.insert_one(doc1)

    doc2 = {
        "status": InvoiceStatus.NEEDS_REVIEW.value,
        "file_hash": "hash_2",
        "normalized_vendor": "acme corp",
        "normalized_invoice_number": "inv-100",
        "data": {
            "vendor": "Acme, Corp.",
            "invoice_number": "INV-100",
            "invoice_date": "2026-12-01",
            "currency": "USD",
            "line_items": [{"description": "Work", "quantity": "1", "unit_price": "100.00", "amount": "100.00"}],
            "subtotal": "100.00",
            "total": "100.00",
        },
        "revision": 0,
    }
    res2 = fake_collection.insert_one(doc2)

    suspected, matches = find_duplicates(
        fake_collection,
        file_hash="hash_2",
        normalized_vendor="acme corp",
        normalized_invoice_number="inv-100",
        exclude_id=res2.inserted_id,
    )
    assert suspected is True
    assert any(m.invoice_id == str(res1.inserted_id) for m in matches)
    assert has_approved_duplicate(fake_collection, "acme corp", "inv-100", exclude_id=res2.inserted_id) is True

    with pytest.raises(HTTPException) as exc:
        review_invoice(
            str(res2.inserted_id),
            ReviewRequest(data={}, action=ReviewAction.APPROVE, revision=0, clerk="Clerk A"),
            fake_collection,
        )
    assert exc.value.status_code == 409
