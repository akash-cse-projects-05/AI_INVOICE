"""Duplicate invoice detection using normalized vendor/invoice number and file hashes."""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

from bson import ObjectId
from pymongo.collection import Collection

from app.models import DuplicateMatch


def normalize_vendor(vendor: Optional[str]) -> Optional[str]:
    """Normalize a vendor name for consistent duplicate matching."""
    if not vendor:
        return None
    cleaned = vendor.lower().strip()
    cleaned = re.sub(r"[^a-z0-9\s]", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned or None


def normalize_invoice_number(invoice_number: Optional[str]) -> Optional[str]:
    """Normalize an invoice number for consistent duplicate matching."""
    if not invoice_number:
        return None
    cleaned = invoice_number.lower().strip()
    cleaned = re.sub(r"\s+", "", cleaned)
    return cleaned or None


def find_duplicates(
    collection: Collection,
    file_hash: str,
    normalized_vendor: Optional[str],
    normalized_invoice_number: Optional[str],
    exclude_id: Optional[ObjectId] = None,
) -> Tuple[bool, List[DuplicateMatch]]:
    """Find potential duplicate invoices by file hash or normalized vendor + invoice number."""
    or_clauses: List[Dict[str, Any]] = [{"file_hash": file_hash}]
    if normalized_vendor and normalized_invoice_number:
        or_clauses.append(
            {
                "normalized_vendor": normalized_vendor,
                "normalized_invoice_number": normalized_invoice_number,
            }
        )

    query: Dict[str, Any] = {"$or": or_clauses}
    if exclude_id is not None:
        query["_id"] = {"$ne": exclude_id}

    matches: List[DuplicateMatch] = []
    seen: set = set()

    for doc in collection.find(query):
        doc_id = str(doc["_id"])
        doc_status = str(doc.get("status", "unknown"))
        data = doc.get("data") or {}

        if doc.get("file_hash") == file_hash:
            key = (doc_id, "file_hash")
            if key not in seen:
                seen.add(key)
                matches.append(
                    DuplicateMatch(
                        invoice_id=doc_id,
                        status=doc_status,
                        match_type="file_hash",
                        vendor=data.get("vendor"),
                        invoice_number=data.get("invoice_number"),
                    )
                )

        if (
            normalized_vendor
            and normalized_invoice_number
            and doc.get("normalized_vendor") == normalized_vendor
            and doc.get("normalized_invoice_number") == normalized_invoice_number
        ):
            key = (doc_id, "vendor_and_invoice_number")
            if key not in seen:
                seen.add(key)
                matches.append(
                    DuplicateMatch(
                        invoice_id=doc_id,
                        status=doc_status,
                        match_type="vendor_and_invoice_number",
                        vendor=data.get("vendor"),
                        invoice_number=data.get("invoice_number"),
                    )
                )

    return len(matches) > 0, matches


def has_approved_duplicate(
    collection: Collection,
    normalized_vendor: Optional[str],
    normalized_invoice_number: Optional[str],
    exclude_id: Optional[ObjectId] = None,
) -> bool:
    """Return True if another approved invoice shares the same normalized vendor and number."""
    if not normalized_vendor or not normalized_invoice_number:
        return False

    query: Dict[str, Any] = {
        "status": "approved",
        "normalized_vendor": normalized_vendor,
        "normalized_invoice_number": normalized_invoice_number,
    }
    if exclude_id is not None:
        query["_id"] = {"$ne": exclude_id}

    return collection.find_one(query, {"_id": 1}) is not None
