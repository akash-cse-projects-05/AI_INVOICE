"""Shared pytest fixtures, in-memory MongoDB collection, and synthetic PDF/image generators."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
import io
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from bson import ObjectId
import fitz  # PyMuPDF
from fastapi.testclient import TestClient
from PIL import Image
import pytest
from pymongo import DESCENDING
from pymongo.collection import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.config import Settings, get_settings
from app.main import create_app
from app.models import InvoiceData, LineItem
from app.routers.invoices import get_invoice_collection
from app.services.ai_extractor import ai_extractor


def _matches_query(doc: Dict[str, Any], query: Dict[str, Any]) -> bool:
    for key, expected in query.items():
        if key == "$or":
            if not any(_matches_query(doc, clause) for clause in expected):
                return False
            continue
        actual = doc.get(key)
        if isinstance(expected, dict):
            if "$ne" in expected and actual == expected["$ne"]:
                return False
            if "$type" in expected and expected["$type"] == "string":
                if not isinstance(actual, str):
                    return False
        else:
            if actual != expected:
                return False
    return True


class _InMemoryCursor:
    def __init__(self, docs: List[Dict[str, Any]]) -> None:
        self._docs = docs

    def sort(self, key: str, direction: int) -> "_InMemoryCursor":
        reverse = direction == DESCENDING
        self._docs.sort(key=lambda d: d.get(key), reverse=reverse)
        return self

    def skip(self, count: int) -> "_InMemoryCursor":
        self._docs = self._docs[count:]
        return self

    def limit(self, count: int) -> "_InMemoryCursor":
        self._docs = self._docs[:count]
        return self

    def __iter__(self):
        return iter(deepcopy(self._docs))


@dataclass
class _InsertOneResult:
    inserted_id: ObjectId


class InMemoryCollection:
    """Minimal PyMongo Collection mock enforcing the approved-duplicate unique partial index."""

    def __init__(self) -> None:
        self._docs: List[Dict[str, Any]] = []

    def create_index(self, *_args: Any, **_kwargs: Any) -> str:
        return "mock_index"

    def _check_approved_unique_index(self, candidate: Dict[str, Any], exclude_id: ObjectId) -> None:
        if (
            candidate.get("status") == "approved"
            and isinstance(candidate.get("normalized_vendor"), str)
            and isinstance(candidate.get("normalized_invoice_number"), str)
        ):
            for other in self._docs:
                if other["_id"] == exclude_id:
                    continue
                if (
                    other.get("status") == "approved"
                    and other.get("normalized_vendor") == candidate["normalized_vendor"]
                    and other.get("normalized_invoice_number") == candidate["normalized_invoice_number"]
                ):
                    raise DuplicateKeyError("E11000 duplicate key error: uniq_approved_vendor_invoice")

    def insert_one(self, doc: Dict[str, Any]) -> _InsertOneResult:
        stored = deepcopy(doc)
        if "_id" not in stored:
            stored["_id"] = ObjectId()
        self._check_approved_unique_index(stored, stored["_id"])
        self._docs.append(stored)
        return _InsertOneResult(inserted_id=stored["_id"])

    def find_one(self, query: Dict[str, Any], projection: Optional[Dict[str, int]] = None) -> Optional[Dict[str, Any]]:
        for doc in self._docs:
            if _matches_query(doc, query):
                res = deepcopy(doc)
                if projection:
                    return {k: res[k] for k in projection if k in res}
                return res
        return None

    def find(self, query: Optional[Dict[str, Any]] = None) -> _InMemoryCursor:
        q = query or {}
        matched = [deepcopy(d) for d in self._docs if _matches_query(d, q)]
        return _InMemoryCursor(matched)

    def count_documents(self, query: Optional[Dict[str, Any]] = None) -> int:
        q = query or {}
        return sum(1 for d in self._docs if _matches_query(d, q))

    def update_one(self, query: Dict[str, Any], update: Dict[str, Any]) -> None:
        for doc in self._docs:
            if _matches_query(doc, query):
                candidate = deepcopy(doc)
                self._apply_update(candidate, update)
                self._check_approved_unique_index(candidate, candidate["_id"])
                doc.clear()
                doc.update(candidate)
                return

    def find_one_and_update(
        self,
        query: Dict[str, Any],
        update: Dict[str, Any],
        return_document: ReturnDocument = ReturnDocument.BEFORE,
    ) -> Optional[Dict[str, Any]]:
        for doc in self._docs:
            if _matches_query(doc, query):
                before = deepcopy(doc)
                candidate = deepcopy(doc)
                self._apply_update(candidate, update)
                self._check_approved_unique_index(candidate, candidate["_id"])
                doc.clear()
                doc.update(candidate)
                return deepcopy(doc) if return_document == ReturnDocument.AFTER else before
        return None

    @staticmethod
    def _apply_update(doc: Dict[str, Any], update: Dict[str, Any]) -> None:
        for k, v in update.get("$set", {}).items():
            doc[k] = deepcopy(v)
        for k, v in update.get("$inc", {}).items():
            doc[k] = int(doc.get(k, 0)) + int(v)
        for k, v in update.get("$push", {}).items():
            doc.setdefault(k, []).append(deepcopy(v))


def make_sample_png_bytes(width: int = 200, height: int = 200) -> bytes:
    """Create a valid in-memory PNG image."""
    img = Image.new("RGB", (width, height), color=(255, 255, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def make_sample_webp_bytes(width: int = 200, height: int = 200) -> bytes:
    """Create a valid in-memory WebP image."""
    img = Image.new("RGB", (width, height), color=(240, 240, 240))
    buf = io.BytesIO()
    img.save(buf, format="WEBP")
    return buf.getvalue()


def make_sample_pdf_bytes(num_pages: int = 1) -> bytes:
    """Create a valid multi-page PDF using PyMuPDF."""
    doc = fitz.open()
    for i in range(num_pages):
        page = doc.new_page(width=595, height=842)
        page.insert_text((72, 72), f"Invoice Page {i + 1}\nVendor: Acme Corp\nTotal: $110.00")
    pdf_bytes = doc.tobytes()
    doc.close()
    return pdf_bytes


@pytest.fixture()
def fake_collection() -> InMemoryCollection:
    return InMemoryCollection()


@pytest.fixture()
def test_settings(tmp_path: Path) -> Settings:
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)
    return Settings(
        mongodb_uri="mongodb://localhost:27017",
        mongodb_db_name="test_ai_invoice",
        model_id="Qwen/Qwen3-VL-2B-Instruct",
        max_upload_size_mb=20,
        upload_dir=upload_dir,
        cors_origins="http://localhost:5173",
    )


@pytest.fixture()
def valid_invoice_data() -> InvoiceData:
    return InvoiceData(
        vendor="Acme Corporation",
        invoice_number="INV-1001",
        invoice_date="2026-12-01",
        due_date="2026-12-31",
        currency="USD",
        line_items=[
            LineItem(description="Widget A", quantity="2", unit_price="50.00", amount="100.00"),
            LineItem(description="Service B", quantity="1", unit_price="25.00", amount="25.00"),
        ],
        subtotal="125.00",
        tax="10.00",
        discount="5.00",
        total="130.00",
    )


@pytest.fixture()
def client(
    fake_collection: InMemoryCollection,
    test_settings: Settings,
    valid_invoice_data: InvoiceData,
    monkeypatch: pytest.MonkeyPatch,
) -> TestClient:
    """FastAPI TestClient wired to in-memory MongoDB and mocked AI extractor."""
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: test_settings
    app.dependency_overrides[get_invoice_collection] = lambda: fake_collection

    monkeypatch.setattr(ai_extractor, "extract", lambda _images, _settings: valid_invoice_data)
    return TestClient(app)
