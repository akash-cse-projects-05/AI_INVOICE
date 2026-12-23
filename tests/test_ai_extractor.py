"""Tests for Qwen3-VL extractor singleton behavior, JSON parsing, and error handling."""

from __future__ import annotations

from types import SimpleNamespace
from contextlib import nullcontext
import sys

from PIL import Image
import pytest

from app.config import Settings
from app.services.ai_extractor import (
    ExtractionError,
    QwenInvoiceExtractor,
    _extract_json_object,
)


def test_extract_json_object_strips_markdown_fences() -> None:
    raw = '```json\n{"vendor": "Acme", "total": 50.0,}\n```'
    parsed = _extract_json_object(raw)
    assert parsed["vendor"] == "Acme"
    assert parsed["total"] == 50.0


def test_extract_json_object_raises_on_invalid_json() -> None:
    with pytest.raises(ExtractionError):
        _extract_json_object("not valid json at all")


def test_extractor_loads_once_and_reuses_model(monkeypatch: pytest.MonkeyPatch, test_settings: Settings) -> None:
    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(inference_mode=nullcontext))
    extractor = QwenInvoiceExtractor()
    load_calls = {"count": 0}

    class FakeTensor:
        shape = (1, 5)

        def to(self, _device: str) -> "FakeTensor":
            return self

        def __getitem__(self, _idx: object) -> "FakeTensor":
            return self

    class FakeProcessor:
        def apply_chat_template(self, *_args: object, **_kwargs: object) -> dict:
            return {"input_ids": FakeTensor()}

        def batch_decode(self, *_args: object, **_kwargs: object) -> list:
            return ['{"vendor": "Test Vendor", "invoice_number": null, "total": 10.0}']

    class FakeModel:
        device = "cpu"

        def eval(self) -> None:
            pass

        def to(self, _device: str) -> "FakeModel":
            return self

        def generate(self, **_kwargs: object) -> FakeTensor:
            return FakeTensor()

    def fake_ensure(settings: Settings) -> None:
        if extractor._model is None:
            load_calls["count"] += 1
            extractor._processor = FakeProcessor()
            extractor._model = FakeModel()
            extractor._loaded_model_id = settings.model_id
            extractor._device = "cpu"

    monkeypatch.setattr(extractor, "_ensure_loaded", fake_ensure)

    img = Image.new("RGB", (64, 64))
    res1 = extractor.extract([img], test_settings)
    res2 = extractor.extract([img], test_settings)

    assert load_calls["count"] == 1
    assert res1.vendor == "Test Vendor"
    assert res1.invoice_number is None
    assert res2.total == 10
