"""PDF page rendering (via PyMuPDF) and image normalization (via Pillow)."""

from __future__ import annotations

from pathlib import Path
from typing import List

import fitz  # PyMuPDF
from PIL import Image, ImageOps


def _cap_image_size(img: Image.Image, max_dim: int) -> Image.Image:
    """Downscale image proportionally if either dimension exceeds max_dim."""
    w, h = img.size
    if max(w, h) <= max_dim:
        return img
    scale = max_dim / float(max(w, h))
    new_size = (max(1, int(w * scale)), max(1, int(h * scale)))
    return img.resize(new_size, Image.Resampling.LANCZOS)


def load_images_from_file(
    file_path: Path,
    content_type: str,
    dpi: int = 110,
    max_pages: int = 10,
    max_image_dim: int = 1024,
) -> List[Image.Image]:
    """Convert an uploaded PDF or image file into RGB PIL Images for VLM inference."""
    if content_type == "application/pdf":
        images: List[Image.Image] = []
        scale = dpi / 72.0
        matrix = fitz.Matrix(scale, scale)
        with fitz.open(str(file_path)) as doc:
            if doc.page_count > max_pages:
                raise ValueError(f"PDF exceeds the {max_pages}-page limit")
            pages_to_render = doc.page_count
            for page_idx in range(pages_to_render):
                page = doc.load_page(page_idx)
                pix = page.get_pixmap(matrix=matrix, alpha=False)
                img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                images.append(_cap_image_size(img, max_image_dim))
        return images

    with Image.open(file_path) as img:
        normalized = ImageOps.exif_transpose(img).convert("RGB")
        return [_cap_image_size(normalized, max_image_dim)]
