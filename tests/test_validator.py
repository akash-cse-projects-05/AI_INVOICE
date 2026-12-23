"""Tests for deterministic financial, date, currency, and required-field validation."""

from __future__ import annotations

from app.models import InvoiceData, LineItem
from app.services.currency import convert_invoice_to_usd
from app.services.validator import validate_invoice_data


def test_valid_invoice_passes_with_no_warnings(valid_invoice_data: InvoiceData) -> None:
    res = validate_invoice_data(valid_invoice_data)
    assert res.is_valid is True
    assert res.can_approve is True
    assert res.warnings == []


def test_missing_required_fields_blocks_approval() -> None:
    data = InvoiceData(vendor=None, invoice_number=None, total=None)
    res = validate_invoice_data(data)
    assert res.is_valid is False
    assert res.can_approve is False
    missing_fields = {w.field for w in res.warnings if w.code == "MISSING_REQUIRED_FIELD"}
    assert {"vendor", "invoice_number", "invoice_date", "currency", "total"} <= missing_fields


def test_line_item_math_mismatch_blocks_approval() -> None:
    data = InvoiceData(
        vendor="Acme Corp",
        invoice_number="INV-1",
        invoice_date="2026-12-01",
        currency="USD",
        line_items=[
            LineItem(description="Item", quantity="3", unit_price="10.00", amount="35.00"),
        ],
        subtotal="35.00",
        total="35.00",
    )
    res = validate_invoice_data(data)
    assert res.can_approve is False
    assert any(w.code == "LINE_ITEM_MATH_MISMATCH" for w in res.warnings)


def test_subtotal_mismatch_blocks_approval() -> None:
    data = InvoiceData(
        vendor="Acme Corp",
        invoice_number="INV-2",
        invoice_date="2026-12-01",
        currency="USD",
        line_items=[
            LineItem(description="Item 1", quantity="1", unit_price="40.00", amount="40.00"),
            LineItem(description="Item 2", quantity="1", unit_price="60.00", amount="60.00"),
        ],
        subtotal="90.00",
        total="90.00",
    )
    res = validate_invoice_data(data)
    assert res.can_approve is False
    assert any(w.code == "SUBTOTAL_MISMATCH" for w in res.warnings)


def test_total_mismatch_blocks_approval() -> None:
    data = InvoiceData(
        vendor="Acme Corp",
        invoice_number="INV-3",
        invoice_date="2026-12-01",
        currency="USD",
        line_items=[
            LineItem(description="Item 1", quantity="2", unit_price="50.00", amount="100.00"),
        ],
        subtotal="100.00",
        tax="10.00",
        discount="5.00",
        total="120.00",  # Expected 105.00
    )
    res = validate_invoice_data(data)
    assert res.can_approve is False
    assert any(w.code == "TOTAL_MISMATCH" for w in res.warnings)


def test_decimal_precision_avoids_float_rounding_error() -> None:
    data = InvoiceData(
        vendor="Acme Corp",
        invoice_number="INV-4",
        invoice_date="2026-12-01",
        currency="EUR",
        line_items=[
            LineItem(description="A", quantity="3", unit_price="0.10", amount="0.30"),
        ],
        subtotal="0.30",
        tax="0.00",
        discount="0.00",
        total="0.30",
    )
    res = validate_invoice_data(data)
    assert res.is_valid is True
    assert res.can_approve is True


def test_invalid_dates_and_currency() -> None:
    data = InvoiceData(
        vendor="Acme Corp",
        invoice_number="INV-5",
        invoice_date="2026-12-15",
        due_date="2026-12-01",
        currency="US",
        line_items=[
            LineItem(description="A", quantity="1", unit_price="10.00", amount="10.00"),
        ],
        subtotal="10.00",
        total="10.00",
    )
    res = validate_invoice_data(data)
    assert res.can_approve is False
    codes = {w.code for w in res.warnings}
    assert "INVALID_CURRENCY_FORMAT" in codes
    assert "DUE_DATE_BEFORE_INVOICE_DATE" in codes


def test_common_date_formats_normalize_to_iso() -> None:
    data = InvoiceData(
        vendor="Acme Corp",
        invoice_number="INV-6",
        invoice_date="04/13/2013",
        due_date="May 1, 2013",
        currency="USD",
        line_items=[
            LineItem(description="A", quantity="1", unit_price="10.00", amount="10.00"),
        ],
        subtotal="10.00",
        total="10.00",
    )
    assert data.invoice_date == "2013-04-13"
    assert data.due_date == "2013-05-01"
    res = validate_invoice_data(data)
    assert res.can_approve is True


def test_eur_invoice_converts_to_usd() -> None:
    eur_data = InvoiceData(
        vendor="Euro Supplier GmbH",
        invoice_number="EU-100",
        invoice_date="2026-12-01",
        currency="EUR",
        line_items=[
            LineItem(description="Hosting", quantity="2", unit_price="50.00", amount="100.00"),
        ],
        subtotal="100.00",
        tax="20.00",
        discount="0.00",
        total="120.00",
    )
    usd_data, orig_cur = convert_invoice_to_usd(eur_data)
    assert orig_cur == "EUR"
    assert usd_data.currency == "USD"
    assert str(usd_data.line_items[0].unit_price) == "54.00"
    assert str(usd_data.line_items[0].amount) == "108.00"
    assert str(usd_data.subtotal) == "108.00"
    assert str(usd_data.tax) == "21.60"
    assert str(usd_data.total) == "129.60"
    res = validate_invoice_data(usd_data)
    assert res.can_approve is True
