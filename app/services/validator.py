"""Deterministic financial, date, currency, and required-field validation."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
import re
from typing import List, Optional

from app.models import InvoiceData, ValidationResult, ValidationWarning

AMOUNT_TOLERANCE = Decimal("0.01")

SUPPORTED_CURRENCIES = {
    "AED", "AUD", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR",
    "GBP", "HKD", "HUF", "IDR", "ILS", "INR", "JPY", "KRW", "MXN",
    "MYR", "NOK", "NZD", "PHP", "PLN", "RON", "SAR", "SEK", "SGD",
    "THB", "TRY", "TWD", "USD", "ZAR",
}

REQUIRED_FIELDS = ("vendor", "invoice_number", "invoice_date", "currency", "total")


def _parse_iso_date(value: Optional[str]) -> Optional[date]:
    if not value:
        return None
    try:
        return date.fromisoformat(value.strip())
    except ValueError:
        return None


def validate_invoice_data(data: InvoiceData) -> ValidationResult:
    """Validate extracted or edited invoice data deterministically using Decimal."""
    warnings: List[ValidationWarning] = []

    # 1. Required fields
    for field_name in REQUIRED_FIELDS:
        val = getattr(data, field_name)
        if val is None or (isinstance(val, str) and not val.strip()):
            warnings.append(
                ValidationWarning(
                    code="MISSING_REQUIRED_FIELD",
                    field=field_name,
                    message=f"Required field '{field_name}' is missing.",
                    severity="error",
                )
            )

    # 2. Currency validation (ISO 4217 3-letter uppercase)
    if data.currency is not None:
        if not re.fullmatch(r"[A-Z]{3}", data.currency):
            warnings.append(
                ValidationWarning(
                    code="INVALID_CURRENCY_FORMAT",
                    field="currency",
                    message="Currency must be a 3-letter ISO 4217 code (e.g., USD, EUR).",
                    severity="error",
                )
            )
        elif data.currency not in SUPPORTED_CURRENCIES:
            warnings.append(
                ValidationWarning(
                    code="UNRECOGNIZED_CURRENCY",
                    field="currency",
                    message=f"Currency '{data.currency}' is not in the supported currency list.",
                    severity="error",
                )
            )

    # 3. Date validation
    parsed_invoice_date = _parse_iso_date(data.invoice_date)
    if data.invoice_date is not None and parsed_invoice_date is None:
        warnings.append(
            ValidationWarning(
                code="INVALID_INVOICE_DATE",
                field="invoice_date",
                message="Invoice date must be a valid YYYY-MM-DD date.",
                severity="error",
            )
        )

    parsed_due_date = _parse_iso_date(data.due_date)
    if data.due_date is not None and parsed_due_date is None:
        warnings.append(
            ValidationWarning(
                code="INVALID_DUE_DATE",
                field="due_date",
                message="Due date must be a valid YYYY-MM-DD date.",
                severity="error",
            )
        )

    if (
        parsed_invoice_date is not None
        and parsed_due_date is not None
        and parsed_due_date < parsed_invoice_date
    ):
        warnings.append(
            ValidationWarning(
                code="DUE_DATE_BEFORE_INVOICE_DATE",
                field="due_date",
                message="Due date cannot be earlier than the invoice date.",
                severity="error",
            )
        )

    # 4. Line item validation (quantity * unit_price == amount)
    if not data.line_items:
        warnings.append(
            ValidationWarning(
                code="NO_LINE_ITEMS",
                field="line_items",
                message="No line items were extracted.",
                severity="error",
            )
        )
    else:
        missing_amounts = False
        for idx, item in enumerate(data.line_items):
            for field in ("quantity", "unit_price"):
                if getattr(item, field) is None:
                    warnings.append(ValidationWarning(
                        code="LINE_ITEM_INCOMPLETE", field=f"line_items[{idx}].{field}",
                        message=f"Line item {idx + 1} is missing {field}.", severity="error",
                    ))
            if not item.description:
                warnings.append(
                    ValidationWarning(
                        code="LINE_ITEM_MISSING_DESCRIPTION",
                        field=f"line_items[{idx}].description",
                        message=f"Line item {idx + 1} is missing a description.",
                        severity="error",
                    )
                )
            if item.quantity is not None and item.quantity < Decimal("0"):
                warnings.append(
                    ValidationWarning(
                        code="NEGATIVE_QUANTITY",
                        field=f"line_items[{idx}].quantity",
                        message=f"Line item {idx + 1} has a negative quantity.",
                        severity="error",
                    )
                )
            if item.unit_price is not None and item.unit_price < Decimal("0"):
                warnings.append(
                    ValidationWarning(
                        code="NEGATIVE_UNIT_PRICE",
                        field=f"line_items[{idx}].unit_price",
                        message=f"Line item {idx + 1} has a negative unit price.",
                        severity="error",
                    )
                )
            if item.amount is None:
                missing_amounts = True
            elif item.quantity is not None and item.unit_price is not None:
                expected_amount = item.quantity * item.unit_price
                if abs(expected_amount - item.amount) > AMOUNT_TOLERANCE:
                    warnings.append(
                        ValidationWarning(
                            code="LINE_ITEM_MATH_MISMATCH",
                            field=f"line_items[{idx}].amount",
                            message=(
                                f"Line item {idx + 1} amount ({item.amount}) does not match "
                                f"quantity × unit price ({expected_amount:.2f})."
                            ),
                            severity="error",
                        )
                    )

        if missing_amounts:
            warnings.append(
                ValidationWarning(
                    code="LINE_ITEM_MISSING_AMOUNT",
                    field="line_items",
                    message="One or more line items are missing an amount.",
                    severity="error",
                )
            )

        # 5. Line item sum vs subtotal
        item_amounts = [item.amount for item in data.line_items if item.amount is not None]
        if item_amounts and data.subtotal is not None:
            line_sum = sum(item_amounts, Decimal("0"))
            if abs(line_sum - data.subtotal) > AMOUNT_TOLERANCE:
                warnings.append(
                    ValidationWarning(
                        code="SUBTOTAL_MISMATCH",
                        field="subtotal",
                        message=(
                            f"Subtotal ({data.subtotal}) does not match sum of line items "
                            f"({line_sum:.2f})."
                        ),
                        severity="error",
                    )
                )

    if data.subtotal is None:
        warnings.append(ValidationWarning(code="MISSING_SUBTOTAL", field="subtotal",
            message="Subtotal is required to verify the total.", severity="error"))

    # 6. Financial totals: subtotal + tax - discount == total
    if data.total is not None and data.total < Decimal("0"):
        warnings.append(
            ValidationWarning(
                code="NEGATIVE_TOTAL",
                field="total",
                message="Invoice total cannot be negative.",
                severity="error",
            )
        )
    if data.tax is not None and data.tax < Decimal("0"):
        warnings.append(
            ValidationWarning(
                code="NEGATIVE_TAX",
                field="tax",
                message="Tax cannot be negative.",
                severity="error",
            )
        )
    if data.discount is not None and data.discount < Decimal("0"):
        warnings.append(
            ValidationWarning(
                code="NEGATIVE_DISCOUNT",
                field="discount",
                message="Discount cannot be negative.",
                severity="error",
            )
        )

    if data.subtotal is not None and data.total is not None:
        tax = data.tax if data.tax is not None else Decimal("0")
        discount = data.discount if data.discount is not None else Decimal("0")
        expected_total = data.subtotal + tax - discount
        if abs(expected_total - data.total) > AMOUNT_TOLERANCE:
            warnings.append(
                ValidationWarning(
                    code="TOTAL_MISMATCH",
                    field="total",
                    message=(
                        f"Total ({data.total}) does not match subtotal + tax - discount "
                        f"({expected_total:.2f})."
                    ),
                    severity="error",
                )
            )

    has_errors = any(w.severity == "error" for w in warnings)
    return ValidationResult(
        is_valid=len(warnings) == 0,
        can_approve=not has_errors,
        warnings=warnings,
    )
