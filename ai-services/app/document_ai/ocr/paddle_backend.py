"""PaddleOCR backend adapter (PRD Section 5.3.3 primary engine for pinned Linux/Docker)."""

from __future__ import annotations

import importlib.util
import threading
from typing import Any

import numpy as np

from app.document_ai.ocr.base import OcrBackend, OcrBackendError, OcrEngineResult
from app.schemas.document_ocr import BoundingBox, OcrToken


class PaddleOcrBackend(OcrBackend):
    """Lazy-loaded PaddleOCR adapter (requires optional ``paddle`` extra on Linux/Docker)."""

    name = "paddleocr"

    def __init__(self, *, lang: str = "en", use_angle_cls: bool = True) -> None:
        self._lang = lang
        self._use_angle_cls = use_angle_cls
        self._engine: Any = None
        self._lock = threading.Lock()

    def is_available(self) -> bool:
        return (
            importlib.util.find_spec("paddleocr") is not None
            and importlib.util.find_spec("paddle") is not None
        )

    def _get_engine(self) -> Any:
        if self._engine is None:
            with self._lock:
                if self._engine is None:
                    try:
                        from paddleocr import PaddleOCR

                        self._engine = PaddleOCR(
                            use_angle_cls=self._use_angle_cls,
                            lang=self._lang,
                            show_log=False,
                        )
                    except Exception as exc:
                        raise OcrBackendError(f"Failed to initialize PaddleOCR: {exc}") from exc
        return self._engine

    def run(self, image_rgb: np.ndarray) -> OcrEngineResult:
        engine = self._get_engine()
        h, w = image_rgb.shape[:2]
        image_bgr = image_rgb[:, :, ::-1].copy()
        try:
            raw_pages = engine.ocr(image_bgr, cls=self._use_angle_cls)
        except Exception as exc:
            raise OcrBackendError(f"PaddleOCR inference failed: {exc}") from exc

        tokens: list[OcrToken] = []
        page_entries = raw_pages[0] if raw_pages and raw_pages[0] else []
        for entry in page_entries:
            quad, (text_raw, score_raw) = entry
            text = str(text_raw).strip()
            if not text:
                continue
            xs = [float(pt[0]) for pt in quad]
            ys = [float(pt[1]) for pt in quad]
            conf = max(0.0, min(1.0, float(score_raw)))
            tokens.append(
                OcrToken(
                    text=text,
                    bbox=BoundingBox.from_abs(min(xs), min(ys), max(xs), max(ys), w, h),
                    confidence=round(conf, 4),
                    source="ocr",
                )
            )
        return OcrEngineResult(
            engine_name=self.name,
            tokens=tokens,
            image_width=w,
            image_height=h,
        )
