"""RapidOCR (PP-OCRv4 ONNX Runtime) backend adapter.

Runs the exact PaddleOCR PP-OCRv4 detection/angle/recognition models via ONNX Runtime,
providing reliable, fast CPU inference on macOS Apple Silicon and Linux containers
without PaddlePaddle ABI version conflicts.
"""

from __future__ import annotations

import importlib.util
import threading
from pathlib import Path
from typing import Any

import numpy as np

from app.document_ai.ocr.base import OcrBackend, OcrBackendError, OcrEngineResult
from app.schemas.document_ocr import BoundingBox, OcrToken

_FULLWIDTH_TO_ASCII = str.maketrans(
    {
        "\uff08": "(",
        "\uff09": ")",
        "\uff0c": ",",
        "\uff1a": ":",
        "\uff1b": ";",
        "\uff05": "%",
        "\uff0d": "-",
        "\uff5c": "|",
    }
)


_DEFAULT_EN_MODELS_DIR = Path(__file__).resolve().parents[3] / ".models" / "rapidocr"


class RapidOcrBackend(OcrBackend):
    """Lazy-loaded RapidOCR ONNX backend tuned for dense invoice/table documents.

    Automatically uses ``en_PP-OCRv4_rec_infer.onnx`` + ``en_dict.txt`` when installed
    under ``ai-services/.models/rapidocr/`` (or via explicit ``rec_model_path`` /
    ``rec_keys_path``) so Latin word spacing stays intact on scanned invoices.
    Falls back cleanly to the bundled multilingual PP-OCRv4 recognizer otherwise.
    """

    name = "rapidocr_ppocrv4_onnx"

    def __init__(
        self,
        *,
        det_limit_side_len: int = 1280,
        enable_cls: bool = False,
        rec_model_path: Path | None = None,
        rec_keys_path: Path | None = None,
    ) -> None:
        self._det_limit_side_len = det_limit_side_len
        self._enable_cls = enable_cls
        self._rec_model_path = rec_model_path
        self._rec_keys_path = rec_keys_path
        self._engine: Any = None
        self._lock = threading.Lock()
        resolved_rec, resolved_keys = self._resolve_english_rec()
        if resolved_rec and resolved_keys:
            self.name = "rapidocr_en_ppocrv4_onnx"

    def _resolve_english_rec(self) -> tuple[Path | None, Path | None]:
        rec = self._rec_model_path or (_DEFAULT_EN_MODELS_DIR / "en_PP-OCRv4_rec_infer.onnx")
        keys = self._rec_keys_path or (_DEFAULT_EN_MODELS_DIR / "en_dict.txt")
        if rec.is_file() and keys.is_file() and rec.stat().st_size > 1_000_000:
            return rec, keys
        return None, None

    def is_available(self) -> bool:
        return importlib.util.find_spec("rapidocr_onnxruntime") is not None

    def _get_engine(self) -> Any:
        if self._engine is None:
            with self._lock:
                if self._engine is None:
                    try:
                        from rapidocr_onnxruntime import RapidOCR

                        resolved_rec, resolved_keys = self._resolve_english_rec()
                        kwargs: dict[str, Any] = {"det_limit_side_len": self._det_limit_side_len}
                        if resolved_rec and resolved_keys:
                            kwargs["rec_model_path"] = str(resolved_rec)
                            kwargs["rec_keys_path"] = str(resolved_keys)
                            self.name = "rapidocr_en_ppocrv4_onnx"
                        self._engine = RapidOCR(**kwargs)
                    except Exception as exc:
                        raise OcrBackendError(f"Failed to initialize RapidOCR: {exc}") from exc
        return self._engine

    def run(self, image_rgb: np.ndarray) -> OcrEngineResult:
        engine = self._get_engine()
        h, w = image_rgb.shape[:2]
        # RapidOCR/OpenCV expect BGR channel ordering.
        image_bgr = image_rgb[:, :, ::-1].copy()
        try:
            raw_result, _elapsed = engine(image_bgr, use_cls=self._enable_cls)
        except Exception as exc:
            raise OcrBackendError(f"RapidOCR inference failed: {exc}") from exc

        tokens: list[OcrToken] = []
        if raw_result:
            for item in raw_result:
                if len(item) < 3:
                    continue
                quad = item[0]
                text = str(item[1]).translate(_FULLWIDTH_TO_ASCII).strip()
                score = float(item[2])
                if not text:
                    continue
                xs = [float(pt[0]) for pt in quad]
                ys = [float(pt[1]) for pt in quad]
                conf = max(0.0, min(1.0, score))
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
