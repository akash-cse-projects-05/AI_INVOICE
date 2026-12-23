"""Tests for file upload validation, corruption rejection, size limits, and PDF/image rendering."""

from __future__ import annotations

import io

from fastapi import HTTPException, UploadFile
import pytest

from app.config import Settings
from app.services.file_storage import validate_and_store_upload
from app.services.pdf_image import load_images_from_file
from tests.conftest import make_sample_pdf_bytes, make_sample_png_bytes, make_sample_webp_bytes


def _make_upload(filename: str, data: bytes) -> UploadFile:
    return UploadFile(filename=filename, file=io.BytesIO(data))


def test_pdf_multipage_upload_and_render(test_settings: Settings) -> None:
    pdf_bytes = make_sample_pdf_bytes(num_pages=3)
    stored = validate_and_store_upload(_make_upload("invoice.pdf", pdf_bytes), test_settings)
    assert stored.content_type == "application/pdf"
    assert stored.page_count == 3
    assert stored.file_path.exists()

    images = load_images_from_file(stored.file_path, stored.content_type, dpi=100, max_pages=10)
    assert len(images) == 3
    assert all(img.mode == "RGB" for img in images)


def test_png_and_webp_upload_and_load(test_settings: Settings) -> None:
    for ext, content_fn, expected_mime in [
        ("png", make_sample_png_bytes, "image/png"),
        ("webp", make_sample_webp_bytes, "image/webp"),
    ]:
        stored = validate_and_store_upload(_make_upload(f"inv.{ext}", content_fn()), test_settings)
        assert stored.content_type == expected_mime
        assert stored.page_count == 1
        images = load_images_from_file(stored.file_path, stored.content_type)
        assert len(images) == 1
        assert images[0].mode == "RGB"


def test_reject_unsupported_extension(test_settings: Settings) -> None:
    with pytest.raises(HTTPException) as exc:
        validate_and_store_upload(_make_upload("malware.exe", b"MZ123"), test_settings)
    assert exc.value.status_code == 415


def test_reject_corrupted_pdf_and_image(test_settings: Settings) -> None:
    with pytest.raises(HTTPException) as exc_pdf:
        validate_and_store_upload(_make_upload("bad.pdf", b"%PDF-1.4 corrupted"), test_settings)
    assert exc_pdf.value.status_code == 400

    with pytest.raises(HTTPException) as exc_png:
        validate_and_store_upload(
            _make_upload("bad.png", b"\x89PNG\r\n\x1a\ncorrupted"),
            test_settings,
        )
    assert exc_png.value.status_code == 400


def test_reject_file_exceeding_max_size(test_settings: Settings) -> None:
    small_settings = Settings(
        upload_dir=test_settings.upload_dir,
        max_upload_size_mb=1,
    )
    oversized = b"%PDF-" + (b"0" * (1024 * 1024 + 10))
    with pytest.raises(HTTPException) as exc:
        validate_and_store_upload(_make_upload("big.pdf", oversized), small_settings)
    assert exc.value.status_code == 413


def test_reject_pdf_over_page_limit(test_settings: Settings) -> None:
    settings = test_settings.model_copy(update={"max_pdf_pages": 2})
    with pytest.raises(HTTPException) as exc:
        validate_and_store_upload(_make_upload("long.pdf", make_sample_pdf_bytes(num_pages=3)), settings)
    assert exc.value.status_code == 400


def test_renderer_never_silently_truncates(test_settings: Settings) -> None:
    stored = validate_and_store_upload(_make_upload("long.pdf", make_sample_pdf_bytes(num_pages=3)), test_settings)
    with pytest.raises(ValueError, match="page limit"):
        load_images_from_file(stored.file_path, stored.content_type, max_pages=2)
