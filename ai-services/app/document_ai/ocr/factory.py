"""OCR engine selection factory with honest fallback chain."""

from __future__ import annotations

from pathlib import Path

from app.core.config import OcrEnginePreference
from app.document_ai.ocr.base import OcrBackend, OcrBackendError
from app.document_ai.ocr.paddle_backend import PaddleOcrBackend
from app.document_ai.ocr.rapid_backend import RapidOcrBackend
from app.document_ai.ocr.tesseract_backend import TesseractOcrBackend


def create_ocr_backend(
    preference: OcrEnginePreference = "auto",
    *,
    rec_model_path: Path | None = None,
    rec_keys_path: Path | None = None,
) -> OcrBackend:
    """Instantiate the requested OCR backend or pick the strongest available engine."""
    candidates: dict[str, OcrBackend] = {
        "rapidocr": RapidOcrBackend(
            rec_model_path=rec_model_path,
            rec_keys_path=rec_keys_path,
        ),
        "paddleocr": PaddleOcrBackend(),
        "tesseract": TesseractOcrBackend(),
    }

    if preference != "auto":
        backend = candidates[preference]
        if not backend.is_available():
            raise OcrBackendError(
                f"Requested OCR backend '{preference}' is not installed or missing system dependencies."
            )
        return backend

    # Auto order: prefer PaddleOCR if full Linux runtime exists, else RapidOCR (PP-OCRv4 ONNX), else Tesseract.
    for key in ("paddleocr", "rapidocr", "tesseract"):
        if candidates[key].is_available():
            return candidates[key]

    raise OcrBackendError(
        "No OCR backend available. Install ai-services with `--extra ocr` (RapidOCR), "
        "`--extra paddle` (Linux), or `--extra tesseract`."
    )
