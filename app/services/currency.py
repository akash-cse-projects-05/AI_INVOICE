"""Deterministic currency conversion to USD using Decimal arithmetic."""

from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP
from typing import Dict, Optional, Tuple

from app.models import InvoiceData, LineItem

# Reference spot rates to convert foreign currencies into USD.
FX_RATES_TO_USD: Dict[str, Decimal] = {
    "USD": Decimal("1.00"),
    "EUR": Decimal("1.08"),
    "GBP": Decimal("1.27"),
    "CAD": Decimal("0.73"),
    "AUD": Decimal("0.65"),
    "CHF": Decimal("1.13"),
    "JPY": Decimal("0.0067"),
    "INR": Decimal("0.012"),
    "SGD": Decimal("0.74"),
    "NZD": Decimal("0.60"),
}

TWO_PLACES = Decimal("0.01")


def _convert_amount(value: Optional[Decimal], rate: Decimal) -> Optional[Decimal]:
    if value is None:
        return None
    return (value * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def convert_invoice_to_usd(data: InvoiceData) -> Tuple[InvoiceData, Optional[str]]:
    """Convert a non-USD invoice's monetary fields to USD using Decimal.

    Returns (converted_data, original_currency_if_converted).
    If currency is None, already USD, or unsupported, returns (data, None).
    """
    if not data.currency:
        return data, None

    code = data.currency.upper().strip()
    if code == "USD" or code not in FX_RATES_TO_USD:
        return data, None

    rate = FX_RATES_TO_USD[code]
    converted_items = [
        LineItem(
            description=item.description,
            quantity=item.quantity,
            unit_price=_convert_amount(item.unit_price, rate),
            amount=_convert_amount(item.amount, rate),
        )
        for item in data.line_items
    ]

    converted = InvoiceData(
        vendor=data.vendor,
        invoice_number=data.invoice_number,
        invoice_date=data.invoice_date,
        due_date=data.due_date,
        currency="USD",
        line_items=converted_items,
        subtotal=_convert_amount(data.subtotal, rate),
        tax=_convert_amount(data.tax, rate),
        discount=_convert_amount(data.discount, rate),
        total=_convert_amount(data.total, rate),
    )
    return converted, code
