"""Abstract OCR backend protocol shared by RapidOCR, PaddleOCR, and Tesseract."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass

import numpy as np

from app.schemas.document_ocr import OcrToken


class OcrBackendError(RuntimeError):
    """Raised when an OCR engine cannot be initialized or fails during inference."""


@dataclass(frozen=True, slots=True)
class OcrEngineResult:
    """Raw token output returned by any OCR backend implementation."""

    engine_name: str
    tokens: list[OcrToken]
    image_width: int
    image_height: int


class OcrBackend(ABC):
    """Common interface for pluggable OCR engines."""

    name: str

    @abstractmethod
    def is_available(self) -> bool:
        """Return True if runtime dependencies and binaries for this engine exist."""

    @abstractmethod
    def run(self, image_rgb: np.ndarray) -> OcrEngineResult:
        """Execute detection + recognition on an ``(H, W, 3)`` uint8 RGB image."""
