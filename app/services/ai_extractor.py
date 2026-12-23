"""Singleton Hugging Face Qwen3-VL-4B-Instruct invoice extractor."""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

from PIL import Image

from app.config import Settings
from app.models import InvoiceData

logger = logging.getLogger(__name__)

EXTRACTION_PROMPT = """You are a precise invoice data extraction system.
Analyze the provided invoice page image(s) and extract structured data into a single JSON object.

Rules:
1. Extract ONLY information that is explicitly visible on the invoice.
2. NEVER invent, guess, or fabricate missing information.
3. Return null for any field that is missing or unreadable.
4. Format dates as YYYY-MM-DD when clearly readable; otherwise return the visible date string or null.
5. Return currency as a 3-letter ISO 4217 code (e.g., USD, EUR, GBP, INR) when identifiable, or null.
6. Return numeric values (quantity, unit_price, amount, subtotal, tax, discount, total) as plain numbers without currency symbols or commas, or null.
7. Output ONLY valid JSON matching this exact schema (no markdown, no explanation):
{
  "vendor": string | null,
  "invoice_number": string | null,
  "invoice_date": string | null,
  "due_date": string | null,
  "currency": string | null,
  "line_items": [
    {
      "description": string | null,
      "quantity": number | null,
      "unit_price": number | null,
      "amount": number | null
    }
  ],
  "subtotal": number | null,
  "tax": number | null,
  "discount": number | null,
  "total": number | null
}"""


class ModelLoadError(RuntimeError):
    """Raised when the VLM model or processor fails to load."""


class ExtractionError(RuntimeError):
    """Raised when VLM inference or JSON parsing fails."""


def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    """Extract and parse a JSON object from raw model output."""
    cleaned = raw_text.strip()
    # Remove markdown code fences if the model included them
    fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, flags=re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1)
    else:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end != -1 and end > start:
            cleaned = cleaned[start : end + 1]

    # Remove trailing commas before } or ] that small VLMs occasionally emit
    repaired = re.sub(r",\s*([}\]])", r"\1", cleaned)

    try:
        parsed = json.loads(repaired)
    except json.JSONDecodeError as exc:
        raise ExtractionError("Model output was not valid JSON") from exc

    if not isinstance(parsed, dict):
        raise ExtractionError("Model output JSON root must be an object")
    return parsed


class QwenInvoiceExtractor:
    """Thread-safe lazy singleton wrapper supporting MLX-VLM (Apple Silicon) and Transformers."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._model: Any = None
        self._processor: Any = None
        self._config: Any = None
        self._backend: Optional[str] = None
        self._loaded_model_id: Optional[str] = None
        self._device: Optional[str] = None

    @property
    def is_loaded(self) -> bool:
        return self._model is not None and self._processor is not None

    @staticmethod
    def _should_use_mlx(model_id: str) -> bool:
        if "mlx" in model_id.lower():
            try:
                import mlx_vlm  # noqa: F401
                return True
            except ImportError:
                return False
        return False

    def _resolve_device_and_dtype(self, preference: str) -> Tuple[str, Any]:
        import torch

        pref = preference.lower().strip()
        if pref == "cuda" or (pref == "auto" and torch.cuda.is_available()):
            dtype = (
                torch.bfloat16
                if torch.cuda.is_bf16_supported()
                else torch.float16
            )
            return "cuda", dtype
        if pref == "mps" and hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            return "mps", torch.bfloat16
        # On Apple Silicon / CPU, bfloat16 avoids MPS 3D-RoPE corruption in Qwen3-VL
        return "cpu", torch.bfloat16

    def _ensure_loaded(self, settings: Settings) -> None:
        """Load the model and processor once on first use (never at startup)."""
        if self._model is not None and self._loaded_model_id == settings.model_id:
            return

        with self._lock:
            if self._model is not None and self._loaded_model_id == settings.model_id:
                return

            if self._should_use_mlx(settings.model_id):
                try:
                    from mlx_vlm import load as mlx_load
                    from mlx_vlm.utils import load_config as mlx_load_config

                    t0 = time.monotonic()
                    logger.info("Loading MLX VLM model %s on Apple Silicon GPU", settings.model_id)
                    model, processor = mlx_load(settings.model_id)
                    if (
                        hasattr(processor, "image_processor")
                        and "fast" in type(processor.image_processor).__name__.lower()
                    ):
                        from transformers import AutoImageProcessor

                        processor.image_processor = AutoImageProcessor.from_pretrained(
                            settings.model_id,
                            use_fast=False,
                        )
                    config = mlx_load_config(settings.model_id)
                    self._model = model
                    self._processor = processor
                    self._config = config
                    self._backend = "mlx"
                    self._loaded_model_id = settings.model_id
                    self._device = "mlx"
                    logger.info("MLX VLM model loaded successfully in %.1fs", time.monotonic() - t0)
                    return
                except Exception as exc:
                    logger.error("Failed to load MLX VLM model: %s", type(exc).__name__)
                    raise ModelLoadError(
                        f"Unable to load MLX vision-language model: {type(exc).__name__}"
                    ) from exc

            try:
                from transformers import AutoModelForImageTextToText, AutoProcessor

                device, dtype = self._resolve_device_and_dtype(settings.device_preference)
                t0 = time.monotonic()
                logger.info(
                    "Loading VLM model %s on device=%s",
                    settings.model_id,
                    device,
                )

                proc_kwargs: Dict[str, Any] = {}
                if "qwen" in settings.model_id.lower():
                    proc_kwargs["min_pixels"] = 256 * 28 * 28
                    proc_kwargs["max_pixels"] = 512 * 28 * 28

                processor = AutoProcessor.from_pretrained(
                    settings.model_id,
                    **proc_kwargs,
                )
                load_kwargs: Dict[str, Any] = {
                    "dtype": dtype,
                    "low_cpu_mem_usage": True,
                }
                if device == "cuda":
                    load_kwargs["device_map"] = "auto"

                model = AutoModelForImageTextToText.from_pretrained(
                    settings.model_id, **load_kwargs
                )
                if device in {"mps", "cpu"}:
                    model = model.to(device)
                model.eval()

                self._processor = processor
                self._model = model
                self._backend = "transformers"
                self._loaded_model_id = settings.model_id
                self._device = device
                logger.info("VLM model loaded successfully in %.1fs", time.monotonic() - t0)
            except Exception as exc:
                logger.error("Failed to load VLM model: %s", type(exc).__name__)
                raise ModelLoadError(
                    f"Unable to load vision-language model: {type(exc).__name__}"
                ) from exc

    def extract(self, images: List[Image.Image], settings: Settings) -> InvoiceData:
        """Run inference on invoice page images and return validated InvoiceData."""
        if not images:
            raise ExtractionError("No images provided for extraction")

        self._ensure_loaded(settings)

        if self._backend == "mlx":
            try:
                import tempfile
                from pathlib import Path
                from mlx_vlm import generate as mlx_generate
                from mlx_vlm.prompt_utils import apply_chat_template as mlx_apply_chat_template

                t_inf = time.monotonic()
                temp_paths: List[str] = []
                try:
                    for idx, img in enumerate(images):
                        tmp = tempfile.NamedTemporaryFile(suffix=f"_p{idx}.jpg", delete=False)
                        img.save(tmp.name, format="JPEG", quality=92)
                        tmp.close()
                        temp_paths.append(tmp.name)

                    formatted_prompt = mlx_apply_chat_template(
                        self._processor,
                        self._config,
                        EXTRACTION_PROMPT,
                        num_images=len(temp_paths),
                    )
                    res = mlx_generate(
                        self._model,
                        self._processor,
                        formatted_prompt,
                        image=temp_paths,
                        max_tokens=settings.max_new_tokens,
                        temp=0.0,
                        verbose=False,
                    )
                    raw_output = res.text if hasattr(res, "text") else str(res)
                finally:
                    for p_str in temp_paths:
                        Path(p_str).unlink(missing_ok=True)
                logger.info("MLX VLM inference completed in %.1fs", time.monotonic() - t_inf)
            except ModelLoadError:
                raise
            except Exception as exc:
                logger.error("MLX VLM inference failed: %s", type(exc).__name__)
                raise ExtractionError(
                    f"Invoice inference failed: {type(exc).__name__}"
                ) from exc

            payload = _extract_json_object(raw_output)
            try:
                return InvoiceData.model_validate(payload)
            except Exception as exc:
                logger.error("Extracted JSON failed schema validation: %s", type(exc).__name__)
                raise ExtractionError("Extracted data failed schema validation") from exc

        try:
            import torch

            content: List[Dict[str, Any]] = [
                {"type": "image", "image": img} for img in images
            ]
            content.append({"type": "text", "text": EXTRACTION_PROMPT})
            messages = [{"role": "user", "content": content}]

            inputs = self._processor.apply_chat_template(
                messages,
                tokenize=True,
                add_generation_prompt=True,
                return_dict=True,
                return_tensors="pt",
            )

            target_device = getattr(self._model, "device", self._device or "cpu")
            inputs = {
                k: v.to(target_device) if hasattr(v, "to") else v
                for k, v in inputs.items()
            }

            t_inf = time.monotonic()
            with torch.inference_mode():
                generated_ids = self._model.generate(
                    **inputs,
                    max_new_tokens=settings.max_new_tokens,
                    do_sample=False,
                )
            logger.info("VLM inference completed in %.1fs", time.monotonic() - t_inf)

            input_len = inputs["input_ids"].shape[1]
            trimmed_ids = generated_ids[:, input_len:]
            decoded = self._processor.batch_decode(
                trimmed_ids,
                skip_special_tokens=True,
                clean_up_tokenization_spaces=False,
            )
            raw_output = decoded[0] if decoded else ""
            if self._device == "mps" and hasattr(torch, "mps"):
                torch.mps.empty_cache()
        except ModelLoadError:
            raise
        except Exception as exc:
            logger.error("VLM inference failed: %s", type(exc).__name__)
            raise ExtractionError(
                f"Invoice inference failed: {type(exc).__name__}"
            ) from exc

        payload = _extract_json_object(raw_output)
        try:
            return InvoiceData.model_validate(payload)
        except Exception as exc:
            logger.error("Extracted JSON failed schema validation: %s", type(exc).__name__)
            raise ExtractionError("Extracted data failed schema validation") from exc


ai_extractor = QwenInvoiceExtractor()
