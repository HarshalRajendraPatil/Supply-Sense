"""Checksum, atomic JSON I/O, and artifact manifest utilities."""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
from pathlib import Path
from typing import Any

_CHUNK_SIZE = 64 * 1024


def compute_bytes_sha256(data: bytes) -> str:
    """Return hex-encoded SHA-256 digest of a byte buffer."""
    return hashlib.sha256(data).hexdigest()


def compute_file_sha256(path: Path | str) -> str:
    """Stream-hash a file with SHA-256 without loading it completely into RAM."""
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        while chunk := handle.read(_CHUNK_SIZE):
            digest.update(chunk)
    return digest.hexdigest()


def atomic_write_json(path: Path | str, payload: Any, *, indent: int = 2) -> Path:
    """Write JSON atomically via a same-directory temp file and replace."""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{target.name}.", suffix=".tmp", dir=target.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=indent, ensure_ascii=False, default=str)
            handle.write("\n")
        os.replace(tmp_name, target)
    except BaseException:
        Path(tmp_name).unlink(missing_ok=True)
        raise
    return target


def read_json(path: Path | str) -> Any:
    """Load UTF-8 JSON from disk."""
    with Path(path).open("r", encoding="utf-8") as handle:
        return json.load(handle)
