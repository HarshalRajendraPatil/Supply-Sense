"""Magic-byte validation and MIME detection matching apps/api/src/utils/fileValidation.js."""

from __future__ import annotations

from pathlib import Path

from app.schemas.document_ocr import SupportedMimeType

_EXTENSION_TO_MIME: dict[str, SupportedMimeType] = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".csv": "text/csv",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}

_PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
_JPEG_SIGNATURE = b"\xff\xd8\xff"
_ZIP_SIGNATURES = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")


class DocumentValidationError(ValueError):
    """Raised when an input document fails size, extension, or magic-byte verification."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def detect_mime_type(file_name: str, declared_mime: str | None = None) -> SupportedMimeType:
    """Resolve a supported MIME type from explicit header or filename extension."""
    if declared_mime:
        normalized = declared_mime.strip().lower()
        if normalized in _EXTENSION_TO_MIME.values():
            return normalized  # type: ignore[return-value]
        raise DocumentValidationError(
            "UNSUPPORTED_MIME_TYPE",
            f"Unsupported MIME type: {declared_mime}",
        )

    ext = Path(file_name).suffix.lower()
    if ext not in _EXTENSION_TO_MIME:
        raise DocumentValidationError(
            "UNSUPPORTED_EXTENSION",
            f"Unsupported file extension: {ext or '(none)'}",
        )
    return _EXTENSION_TO_MIME[ext]


def validate_document_bytes(
    data: bytes,
    mime_type: SupportedMimeType,
    *,
    max_bytes: int = 25 * 1024 * 1024,
) -> None:
    """Verify non-empty size limit and true binary magic-byte header."""
    if not data:
        raise DocumentValidationError("FILE_EMPTY", "Document buffer is empty")
    if len(data) > max_bytes:
        raise DocumentValidationError(
            "FILE_TOO_LARGE",
            f"Document size {len(data)} bytes exceeds limit of {max_bytes} bytes",
        )

    if mime_type == "application/pdf":
        if not data[:5].startswith(b"%PDF"):
            raise DocumentValidationError(
                "INVALID_FILE_SIGNATURE",
                "File header does not match PDF signature (%PDF)",
            )
    elif mime_type == "image/png":
        if not data[:8].startswith(_PNG_SIGNATURE):
            raise DocumentValidationError(
                "INVALID_FILE_SIGNATURE",
                "File header does not match PNG signature",
            )
    elif mime_type == "image/jpeg":
        if not data[:3].startswith(_JPEG_SIGNATURE):
            raise DocumentValidationError(
                "INVALID_FILE_SIGNATURE",
                "File header does not match JPEG signature",
            )
    elif mime_type == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
        if data[:4] not in _ZIP_SIGNATURES:
            raise DocumentValidationError(
                "INVALID_FILE_SIGNATURE",
                "File header does not match XLSX archive signature",
            )
    elif mime_type == "text/csv":
        if b"\x00" in data[:4096]:
            raise DocumentValidationError(
                "INVALID_FILE_SIGNATURE",
                "CSV file contains invalid binary null bytes",
            )
    else:
        raise DocumentValidationError("UNSUPPORTED_MIME_TYPE", f"Unsupported MIME type: {mime_type}")
