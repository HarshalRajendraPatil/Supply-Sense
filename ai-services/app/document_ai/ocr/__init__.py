"""Pluggable OCR backend adapters and OpenCV image preprocessing."""

from app.document_ai.ocr.base import OcrBackend, OcrBackendError, OcrEngineResult
from app.document_ai.ocr.factory import create_ocr_backend
from app.document_ai.ocr.preprocess import PreprocessedImage, preprocess_image_for_ocr

__all__ = [
    "OcrBackend",
    "OcrBackendError",
    "OcrEngineResult",
    "PreprocessedImage",
    "create_ocr_backend",
    "preprocess_image_for_ocr",
]
