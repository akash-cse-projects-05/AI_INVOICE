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


def test_exact_file_duplicate_blocks_even_if_vendor_changes(fake_collection, valid_invoice_data) -> None:
    data = valid_invoice_data.model_dump(mode="json")
    fake_collection.insert_one({
        "status": "approved", "file_hash": "same", "data": data, "revision": 1,
        "normalized_vendor": normalize_vendor(data["vendor"]),
        "normalized_invoice_number": normalize_invoice_number(data["invoice_number"]),
    })
    other = fake_collection.insert_one({
        "status": "pending_review", "file_hash": "same", "data": data, "revision": 0,
    })
    with pytest.raises(HTTPException) as exc:
        review_invoice(str(other.inserted_id), ReviewRequest(
            data={"vendor": "Different vendor"}, action=ReviewAction.APPROVE, revision=0, clerk="Clerk"
        ), fake_collection)
    assert exc.value.status_code == 409


def test_index_failure_aborts_database_startup(monkeypatch: pytest.MonkeyPatch) -> None:
    from pymongo.errors import PyMongoError
    from app import db
    from app.config import Settings

    def fail_indexes(_collection):
        raise PyMongoError("Index creation failed")

    monkeypatch.setattr(db, "ensure_indexes", fail_indexes)
    manager = db.DatabaseManager()
    with pytest.raises(PyMongoError):
        manager.connect(Settings())
    assert manager.client is None
    assert manager.db is None


def test_legacy_converted_invoice_needs_currency_reconciliation(fake_collection, valid_invoice_data) -> None:
    data = valid_invoice_data.model_dump(mode="json")
    legacy = fake_collection.insert_one({
        "status": "pending_review", "file_hash": "legacy", "data": {**data, "currency": "USD"},
        "original_extraction": {**data, "currency": "EUR"}, "revision": 0,
    })
    with pytest.raises(HTTPException) as exc:
        review_invoice(str(legacy.inserted_id), ReviewRequest(
            data={}, action=ReviewAction.APPROVE, revision=0, clerk="Clerk"
        ), fake_collection)
    assert exc.value.status_code == 422
