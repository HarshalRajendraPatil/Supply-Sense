"""Optional pytesseract fallback backend (PRD Section 5.3.3)."""

from __future__ import annotations

import importlib.util
import shutil

import numpy as np

from app.document_ai.ocr.base import OcrBackend, OcrBackendError, OcrEngineResult
from app.schemas.document_ocr import BoundingBox, OcrToken


class TesseractOcrBackend(OcrBackend):
    """Lightweight Tesseract fallback when system ``tesseract`` binary is installed."""

    name = "pytesseract"

    def __init__(self, *, lang: str = "eng") -> None:
        self._lang = lang

    def is_available(self) -> bool:
        return (
            importlib.util.find_spec("pytesseract") is not None
            and shutil.which("tesseract") is not None
        )

    def run(self, image_rgb: np.ndarray) -> OcrEngineResult:
        if not self.is_available():
            raise OcrBackendError("pytesseract or system tesseract binary is not available")
        import pytesseract
        from pytesseract import Output

        h, w = image_rgb.shape[:2]
        try:
            data = pytesseract.image_to_data(image_rgb, lang=self._lang, output_type=Output.DICT)
        except Exception as exc:
            raise OcrBackendError(f"Tesseract inference failed: {exc}") from exc

        tokens: list[OcrToken] = []
        n = len(data.get("text", []))
        for i in range(n):
            text = str(data["text"][i]).strip()
            conf_raw = float(data["conf"][i])
            if not text or conf_raw < 0:
                continue
            x0 = float(data["left"][i])
            y0 = float(data["top"][i])
            x1 = x0 + float(data["width"][i])
            y1 = y0 + float(data["height"][i])
            tokens.append(
                OcrToken(
                    text=text,
                    bbox=BoundingBox.from_abs(x0, y0, x1, y1, w, h),
                    confidence=round(max(0.0, min(1.0, conf_raw / 100.0)), 4),
                    source="ocr",
                )
            )
        return OcrEngineResult(
            engine_name=self.name,
            tokens=tokens,
            image_width=w,
            image_height=h,
        )
