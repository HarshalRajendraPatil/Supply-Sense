"""Lazy-loaded `sentence-transformers` (`all-MiniLM-L6-v2`) embedding service.

Computes L2-normalized 384-dimensional vectors so cosine similarity reduces to a
fast matrix dot product. Includes a bounded in-memory hash cache so repeated queries
avoid redundant transformer forward passes.
"""

from __future__ import annotations

import hashlib
import threading
from collections import OrderedDict
from typing import Any

import numpy as np

DEFAULT_MODEL_NAME = "sentence-transformers/all-MiniLM-L6-v2"
DEFAULT_EMBEDDING_DIM = 384


class EmbedderUnavailableError(RuntimeError):
    """Raised when sentence-transformers or model weights cannot be loaded."""


class SentenceTransformerEmbedder:
    """Thread-safe lazy singleton wrapper around `SentenceTransformer`."""

    def __init__(
        self,
        model_name: str = DEFAULT_MODEL_NAME,
        *,
        cache_size: int = 2048,
        device: str = "cpu",
    ) -> None:
        self.model_name = model_name
        self._cache_size = cache_size
        self._device = device
        self._model: Any = None
        self._dim: int = DEFAULT_EMBEDDING_DIM
        self._lock = threading.Lock()
        self._cache: OrderedDict[str, np.ndarray] = OrderedDict()

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    @property
    def embedding_dim(self) -> int:
        return self._dim

    def _ensure_loaded(self) -> Any:
        if self._model is not None:
            return self._model
        with self._lock:
            if self._model is not None:
                return self._model
            try:
                from sentence_transformers import SentenceTransformer

                model = SentenceTransformer(self.model_name, device=self._device)
                dim_fn = getattr(model, "get_embedding_dimension", None) or model.get_sentence_embedding_dimension
                dim = int(dim_fn())
                self._model = model
                self._dim = dim
            except Exception as exc:
                raise EmbedderUnavailableError(
                    f"Failed to load embedding model '{self.model_name}': {exc}"
                ) from exc
        return self._model

    def warmup(self) -> None:
        """Load model weights and execute a tiny encode pass during server startup."""
        self.encode(["industrial sensor warmup"])

    @staticmethod
    def _text_key(text: str) -> str:
        return hashlib.sha256(text.encode("utf-8")).hexdigest()

    def encode(self, texts: list[str]) -> np.ndarray:
        """Return float32 L2-normalized embedding matrix of shape `(len(texts), dim)`."""
        if not texts:
            return np.empty((0, self._dim), dtype=np.float32)

        model = self._ensure_loaded()
        keys = [self._text_key(t) for t in texts]
        results: list[np.ndarray | None] = [None] * len(texts)
        missing_indices: list[int] = []
        missing_texts: list[str] = []

        with self._lock:
            for idx, key in enumerate(keys):
                cached = self._cache.get(key)
                if cached is not None:
                    self._cache.move_to_end(key)
                    results[idx] = cached
                else:
                    missing_indices.append(idx)
                    missing_texts.append(texts[idx])

        if missing_texts:
            encoded = model.encode(
                missing_texts,
                batch_size=32,
                normalize_embeddings=True,
                show_progress_bar=False,
                convert_to_numpy=True,
            )
            encoded = np.asarray(encoded, dtype=np.float32)
            if encoded.ndim == 1:
                encoded = encoded.reshape(1, -1)
            with self._lock:
                for pos, orig_idx in enumerate(missing_indices):
                    vec = encoded[pos]
                    results[orig_idx] = vec
                    key = keys[orig_idx]
                    self._cache[key] = vec
                    self._cache.move_to_end(key)
                    while len(self._cache) > self._cache_size:
                        self._cache.popitem(last=False)

        return np.vstack([r for r in results if r is not None]).astype(np.float32)
