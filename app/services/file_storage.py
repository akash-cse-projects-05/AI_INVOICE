"""Secure file upload validation, hashing, and local storage."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import io
from pathlib import Path
from typing import Dict, Tuple
import uuid

import fitz  # PyMuPDF
from fastapi import HTTPException, UploadFile, status
from PIL import Image, UnidentifiedImageError

from app.config import Settings

ALLOWED_EXTENSIONS: Dict[str, str] = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}


@dataclass(frozen=True)
class StoredFileInfo:
    """Metadata for a validated and persisted invoice file."""

    stored_filename: str
    original_filename: str
    content_type: str
    file_size: int
    file_hash: str
    page_count: int
    file_path: Path


def _matches_magic_bytes(content: bytes, expected_mime: str) -> bool:
    """Verify file header magic bytes match the expected MIME type."""
    if expected_mime == "application/pdf":
        return content.startswith(b"%PDF-")
    if expected_mime == "image/png":
        return content.startswith(b"\x89PNG\r\n\x1a\n")
    if expected_mime == "image/jpeg":
        return content.startswith(b"\xff\xd8\xff")
    if expected_mime == "image/webp":
        return len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP"
    return False


def _validate_file_integrity(content: bytes, expected_mime: str) -> int:
    """Verify file is not corrupted and return page count (1 for images)."""
    if expected_mime == "application/pdf":
        try:
            with fitz.open(stream=content, filetype="pdf") as doc:
                if doc.page_count < 1:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="PDF file contains no pages",
                    )
                # Render/load first page metadata to detect structural corruption
                _ = doc.load_page(0).rect
                return doc.page_count
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Corrupted or unreadable PDF file",
            ) from exc

    # Image validation (PNG, JPEG, WebP)
    try:
        with Image.open(io.BytesIO(content)) as img:
            img.verify()
        with Image.open(io.BytesIO(content)) as img:
            img.load()
        return 1
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Corrupted or unreadable image file",
        ) from exc


def validate_and_store_upload(
    upload: UploadFile,
    settings: Settings,
) -> StoredFileInfo:
    """Validate an uploaded invoice file, hash it, and save it with a unique ID."""
    raw_name = Path(upload.filename or "invoice").name
    ext = Path(raw_name).suffix.lower()

    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Unsupported file type. Allowed types: PDF, PNG, JPG, JPEG, WebP.",
        )

    expected_mime = ALLOWED_EXTENSIONS[ext]

    # Read up to max_upload_size_bytes + 1 to enforce size limit without unbounded memory
    max_bytes = settings.max_upload_size_bytes
    content = upload.file.read(max_bytes + 1)
    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty",
        )
    if len(content) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds maximum allowed size of {settings.max_upload_size_mb} MB",
        )

    if not _matches_magic_bytes(content, expected_mime):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File content does not match its file extension",
        )

    page_count = _validate_file_integrity(content, expected_mime)
    if page_count > settings.max_pdf_pages:
        raise HTTPException(status_code=400, detail=f"PDF exceeds the {settings.max_pdf_pages}-page limit")
    file_hash = hashlib.sha256(content).hexdigest()

    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    stored_filename = f"{uuid.uuid4().hex}{ext}"
    file_path = settings.upload_dir / stored_filename

    with open(file_path, "wb") as out_file:
        out_file.write(content)

    return StoredFileInfo(
        stored_filename=stored_filename,
        original_filename=raw_name,
        content_type=expected_mime,
        file_size=len(content),
        file_hash=file_hash,
        page_count=page_count,
        file_path=file_path,
    )
