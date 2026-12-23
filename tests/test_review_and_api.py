"""End-to-end API tests for upload, listing, file download, review, concurrency, and CSV export."""

from __future__ import annotations

from fastapi.testclient import TestClient
import pytest

from app.models import InvoiceData, LineItem
from app.services.ai_extractor import ExtractionError, ai_extractor
from tests.conftest import make_sample_pdf_bytes, make_sample_png_bytes


def test_health_endpoint(client: TestClient) -> None:
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["model_id"] == "Qwen/Qwen3-VL-2B-Instruct"
    assert body["upload_dir_ready"] is True


def test_upload_review_approve_and_export_flow(client: TestClient) -> None:
    pdf_bytes = make_sample_pdf_bytes(num_pages=2)
    upload_resp = client.post(
        "/invoices",
        files={"file": ("invoice.pdf", pdf_bytes, "application/pdf")},
    )
    assert upload_resp.status_code == 201
    inv = upload_resp.json()
    inv_id = inv["id"]
    assert inv["status"] == "pending_review"
    assert inv["page_count"] == 2
    assert inv["revision"] == 0
    assert inv["original_extraction"]["vendor"] == "Acme Corporation"

    # Fetch single invoice and file (inline by default, attachment on ?download=true)
    assert client.get(f"/invoices/{inv_id}").status_code == 200
    file_resp = client.get(f"/invoices/{inv_id}/file")
    assert file_resp.status_code == 200
    assert file_resp.headers["content-type"] == "application/pdf"
    assert file_resp.headers["content-disposition"].startswith("inline;")

    dl_resp = client.get(f"/invoices/{inv_id}/file?download=true")
    assert dl_resp.status_code == 200
    assert dl_resp.headers["content-disposition"].startswith("attachment;")

    # Edit line items & save (revision 0 -> 1)
    save_resp = client.patch(
        f"/invoices/{inv_id}/review",
        json={
            "data": {
                "line_items": [
                    {"description": "Updated Item", "quantity": 2, "unit_price": 62.50, "amount": 125.00}
                ]
            },
            "action": "save",
            "revision": 0,
            "clerk": "Demo clerk",
            "notes": "Consolidated line items",
        },
    )
    assert save_resp.status_code == 200
    saved = save_resp.json()
    assert saved["revision"] == 1
    assert saved["original_extraction"]["line_items"][0]["description"] == "Widget A"
    assert saved["data"]["line_items"][0]["description"] == "Updated Item"

    # Stale revision must fail with 409 Conflict
    stale_resp = client.patch(
        f"/invoices/{inv_id}/review",
        json={"data": {}, "action": "approve", "revision": 0, "clerk": "Demo clerk", "notes": ""},
    )
    assert stale_resp.status_code == 409

    # Approve with current revision (1 -> 2)
    approve_resp = client.patch(
        f"/invoices/{inv_id}/review",
        json={"data": {}, "action": "approve", "revision": 1, "clerk": "Demo clerk", "notes": "Verified"},
    )
    assert approve_resp.status_code == 200
    approved = approve_resp.json()
    assert approved["status"] == "approved"
    assert approved["revision"] == 2
    assert len(approved["review_history"]) == 2

    # CSV & JSON exports include approved invoice
    csv_resp = client.get("/invoices/export/csv?status=approved")
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.headers["content-type"]
    assert "Acme Corporation" in csv_resp.text

    json_export_resp = client.get("/invoices/export/json?status=approved")
    assert json_export_resp.status_code == 200
    assert json_export_resp.json()[0]["id"] == inv_id

    single_json_resp = client.get(f"/invoices/{inv_id}/json")
    assert single_json_resp.status_code == 200
    assert single_json_resp.json()["data"]["vendor"] == "Acme Corporation"


def test_block_approval_when_totals_invalid(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bad_data = InvoiceData(
        vendor="Broken Co",
        invoice_number="INV-ERR",
        invoice_date="2026-12-01",
        currency="USD",
        line_items=[LineItem(description="Item", quantity="1", unit_price="50.00", amount="50.00")],
        subtotal="50.00",
        total="999.00",
    )
    monkeypatch.setattr(ai_extractor, "extract", lambda _images, _settings: bad_data)

    upload_resp = client.post(
        "/invoices",
        files={"file": ("bad_total.png", make_sample_png_bytes(), "image/png")},
    )
    assert upload_resp.status_code == 201
    inv = upload_resp.json()
    assert inv["status"] == "needs_review"
    assert inv["can_approve"] is False

    approve_resp = client.patch(
        f"/invoices/{inv['id']}/review",
        json={"data": {}, "action": "approve", "revision": 0, "clerk": "Demo clerk", "notes": ""},
    )
    assert approve_resp.status_code == 422


def test_duplicate_file_upload_flagged_and_second_approval_blocked(client: TestClient) -> None:
    png_bytes = make_sample_png_bytes()
    first = client.post("/invoices", files={"file": ("a.png", png_bytes, "image/png")}).json()
    assert client.patch(
        f"/invoices/{first['id']}/review",
        json={"data": {}, "action": "approve", "revision": 0, "clerk": "Demo clerk", "notes": ""},
    ).status_code == 200

    second_resp = client.post("/invoices", files={"file": ("b.png", png_bytes, "image/png")})
    assert second_resp.status_code == 201
    second = second_resp.json()
    assert second["duplicate_suspected"] is True
    assert second["status"] == "needs_review"

    dup_approve = client.patch(
        f"/invoices/{second['id']}/review",
        json={"data": {}, "action": "approve", "revision": 0, "clerk": "Demo clerk", "notes": ""},
    )
    assert dup_approve.status_code == 409


def test_invalid_object_id_returns_400(client: TestClient) -> None:
    assert client.get("/invoices/not-a-valid-id").status_code == 400
    assert client.patch(
        "/invoices/not-a-valid-id/review",
        json={"data": {}, "action": "reject", "revision": 0, "clerk": "Demo clerk", "notes": ""},
    ).status_code == 400


def test_extraction_failure_marks_invoice_failed(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _boom(_images, _settings):
        raise ExtractionError("Simulated inference error")

    monkeypatch.setattr(ai_extractor, "extract", _boom)
    resp = client.post(
        "/invoices",
        files={"file": ("fail.png", make_sample_png_bytes(), "image/png")},
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["status"] == "failed"
    assert "Simulated inference error" in body["error_message"]


def test_bulk_upload_handles_mixed_valid_and_invalid_files(client: TestClient) -> None:
    pdf_bytes = make_sample_pdf_bytes(num_pages=1)
    png_bytes = make_sample_png_bytes()

    resp = client.post(
        "/invoices/bulk",
        files=[
            ("files", ("inv1.pdf", pdf_bytes, "application/pdf")),
            ("files", ("inv2.png", png_bytes, "image/png")),
            ("files", ("bad.exe", b"MZ123", "application/octet-stream")),
        ],
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["total"] == 3
    assert body["succeeded"] == 2
    assert body["failed"] == 1
    assert body["results"][0]["success"] is True
    assert body["results"][1]["success"] is True
    assert body["results"][2]["success"] is False
    assert "Unsupported file type" in body["results"][2]["error"]


def test_batch_approval_is_unavailable(client: TestClient) -> None:
    response = client.post("/invoices/approve-all", json={"clerk": "Demo"})
    assert response.status_code in (404, 405)


def test_review_history_preserves_before_and_after(client: TestClient) -> None:
    response = client.post("/invoices", files={"file": ("a.png", make_sample_png_bytes(), "image/png")})
    invoice = response.json()
    result = client.patch(f"/invoices/{invoice['id']}/review", json={
        "data": {"vendor": "Corrected Vendor"}, "action": "save",
        "revision": 0, "clerk": "Clerk", "notes": "Compared source",
    })
    assert result.status_code == 200
    event = result.json()["review_history"][-1]
    assert event["previous_data"]["vendor"] == invoice["data"]["vendor"]
    assert event["new_data"]["vendor"] == "Corrected Vendor"


def test_completed_invoice_cannot_be_modified(client: TestClient) -> None:
    response = client.post("/invoices", files={"file": ("a.png", make_sample_png_bytes(), "image/png")})
    invoice = response.json()
    url = f"/invoices/{invoice['id']}/review"
    approved = client.patch(url, json={"data": {}, "action": "approve", "revision": 0, "clerk": "Clerk"})
    assert approved.status_code == 200
    edit = client.patch(url, json={"data": {}, "action": "save", "revision": 1, "clerk": "Clerk"})
    assert edit.status_code == 409


def test_bulk_extraction_failure_is_counted(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    def fail(*_args):
        raise ExtractionError("Unreadable")
    monkeypatch.setattr(ai_extractor, "extract", fail)
    response = client.post("/invoices/bulk", files=[("files", ("bad.png", make_sample_png_bytes(), "image/png"))])
    assert response.status_code == 201
    assert response.json()["failed"] == 1
    assert response.json()["succeeded"] == 0
    assert response.json()["results"][0]["invoice"]["status"] == "failed"
