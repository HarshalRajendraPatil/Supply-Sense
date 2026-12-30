"""Environment-backed configuration for SupplySense AI modules."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

OcrEnginePreference = Literal["auto", "rapidocr", "paddleocr", "tesseract"]


class AiServiceSettings(BaseSettings):
    """Validated runtime settings shared across standalone scripts and future FastAPI services."""

    model_config = SettingsConfigDict(
        env_prefix="SUPPLYSENSE_AI_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    env: Literal["development", "test", "staging", "production"] = "development"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    log_json: bool = False

    # Private HTTP service settings (FastAPI internal boundary)
    service_host: str = "127.0.0.1"
    service_port: int = Field(default=8001, ge=1, le=65535)
    service_token: str = ""
    require_service_token: bool = False
    warmup_on_startup: bool = False

    # Document OCR & layout settings
    ocr_engine: OcrEnginePreference = "auto"
    pdf_render_dpi: int = Field(default=280, ge=72, le=400)
    pdf_max_render_dim: int = Field(default=3200, ge=800, le=6000)
    pdf_digital_min_chars_per_page: int = Field(default=40, ge=1)
    pdf_digital_max_image_ratio: float = Field(default=0.85, ge=0.1, le=1.0)
    max_document_bytes: int = Field(default=25 * 1024 * 1024, ge=1024)
    max_document_pages: int = Field(default=50, ge=1, le=500)
    ocr_enable_preprocessing: bool = True
    ocr_max_skew_degrees: float = Field(default=12.0, ge=1.0, le=30.0)
    ocr_min_confidence_review_flag: float = Field(default=0.75, ge=0.0, le=1.0)
    ocr_rec_model_path: Path | None = None
    ocr_rec_keys_path: Path | None = None

    # Product Matching (`all-MiniLM-L6-v2` embeddings)
    matching_model_name: str = "sentence-transformers/all-MiniLM-L6-v2"
    matching_device: str = "cpu"
    matching_cache_size: int = Field(default=2048, ge=64, le=20000)
    matching_warmup_on_startup: bool = False

    # Paths relative to repository root (auto-resolved when invoked from ai-services/)
    repo_root: Path = Field(
        default_factory=lambda: Path(__file__).resolve().parents[3],
    )

    @property
    def datasets_dir(self) -> Path:
        return self.repo_root / "datasets"

    @property
    def eval_reports_dir(self) -> Path:
        return self.repo_root / "ai-services" / "eval_reports"


@lru_cache(maxsize=1)
def get_settings() -> AiServiceSettings:
    """Return a cached settings instance."""
    return AiServiceSettings()
