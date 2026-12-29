"""Scan degradation renderer creating realistic noisy/skewed PDFs, PNGs, JPEGs, and hybrid PDFs."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Literal

import numpy as np
import pymupdf
from PIL import Image, ImageFilter

DegradationLevel = Literal["mild", "heavy"]


def _apply_scan_effects(
    img: Image.Image,
    level: DegradationLevel,
    rng: np.random.Generator,
) -> tuple[Image.Image, float]:
    """Simulate real flatbed/phone-scan artifacts and return (degraded_image, skew_deg)."""
    rgb = img.convert("RGB")
    arr = np.asarray(rgb, dtype=np.float32)

    if level == "mild":
        skew_deg = float(rng.uniform(-1.6, 1.6))
        noise_std = 4.5
        blur_radius = 0.25
        illumination_drop = 14.0
        paper_tint = np.array([250.0, 249.0, 244.0], dtype=np.float32)
        jpeg_quality = 82
    else:
        skew_deg = float(rng.choice([-1.0, 1.0]) * rng.uniform(2.2, 4.0))
        noise_std = 11.5
        blur_radius = 0.65
        illumination_drop = 28.0
        paper_tint = np.array([244.0, 240.0, 230.0], dtype=np.float32)
        jpeg_quality = 62

    # Warm paper tint (scale white slightly down)
    arr = arr * (paper_tint / 255.0)

    # Subtle uneven lighting gradient across page
    h, w, _ = arr.shape
    gx = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
    gy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    shadow = illumination_drop * (0.45 * gx + 0.55 * (gy - 0.5) ** 2 * 2.0)
    arr -= shadow[:, :, None]

    # Additive Gaussian sensor noise
    noise = rng.normal(0.0, noise_std, size=arr.shape).astype(np.float32)
    arr = np.clip(arr + noise, 0, 255).astype(np.uint8)

    out = Image.fromarray(arr, mode="RGB")
    if blur_radius > 0:
        out = out.filter(ImageFilter.GaussianBlur(radius=blur_radius))

    # Slight rotation skew preserving full page content on paper background
    fill_rgb = tuple(int(c) for c in paper_tint)
    out = out.rotate(skew_deg, resample=Image.Resampling.BICUBIC, expand=False, fillcolor=fill_rgb)

    # Round-trip through JPEG compression to mimic scanner output
    buf = io.BytesIO()
    out.save(buf, format="JPEG", quality=jpeg_quality)
    buf.seek(0)
    return Image.open(buf).convert("RGB"), skew_deg


def _render_pdf_pages_to_pil(pdf_path: Path, dpi: int = 180) -> list[Image.Image]:
    doc = pymupdf.open(str(pdf_path))
    zoom = dpi / 72.0
    matrix = pymupdf.Matrix(zoom, zoom)
    images: list[Image.Image] = []
    try:
        for page in doc:
            pix = page.get_pixmap(matrix=matrix, alpha=False)
            images.append(Image.frombytes("RGB", (pix.width, pix.height), pix.samples))
    finally:
        doc.close()
    return images


def degrade_pdf_to_scanned_pdf(
    source_pdf: Path,
    output_pdf: Path,
    level: DegradationLevel,
    rng: np.random.Generator,
    *,
    dpi: int = 180,
) -> float:
    """Rasterize every page, apply scan noise/skew, and save as an image-only PDF."""
    output_pdf.parent.mkdir(parents=True, exist_ok=True)
    raw_pages = _render_pdf_pages_to_pil(source_pdf, dpi=dpi)
    degraded_pages: list[Image.Image] = []
    first_skew = 0.0
    for idx, page_img in enumerate(raw_pages):
        deg_img, skew = _apply_scan_effects(page_img, level=level, rng=rng)
        if idx == 0:
            first_skew = skew
        degraded_pages.append(deg_img)

    out_doc = pymupdf.open()
    src_doc = pymupdf.open(str(source_pdf))
    try:
        for src_page, deg_img in zip(src_doc, degraded_pages, strict=True):
            buf = io.BytesIO()
            deg_img.save(buf, format="JPEG", quality=80 if level == "mild" else 65)
            new_page = out_doc.new_page(width=src_page.rect.width, height=src_page.rect.height)
            new_page.insert_image(new_page.rect, stream=buf.getvalue())
        out_doc.save(str(output_pdf), deflate=True)
    finally:
        src_doc.close()
        out_doc.close()
    return first_skew


def degrade_pdf_to_images(
    source_pdf: Path,
    output_path: Path,
    image_format: Literal["PNG", "JPEG"],
    level: DegradationLevel,
    rng: np.random.Generator,
    *,
    dpi: int = 190,
) -> float:
    """Render page 1 of ``source_pdf`` into a degraded PNG or JPEG scan."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    page_img = _render_pdf_pages_to_pil(source_pdf, dpi=dpi)[0]
    deg_img, skew = _apply_scan_effects(page_img, level=level, rng=rng)
    if image_format == "JPEG":
        deg_img.save(str(output_path), format="JPEG", quality=78 if level == "mild" else 60)
    else:
        deg_img.save(str(output_path), format="PNG")
    return skew


def create_hybrid_pdf(
    source_pdf: Path,
    output_pdf: Path,
    rng: np.random.Generator,
    *,
    dpi: int = 180,
) -> float:
    """Keep page 1 as crisp digital text and convert page 2+ into scanned images."""
    output_pdf.parent.mkdir(parents=True, exist_ok=True)
    src_doc = pymupdf.open(str(source_pdf))
    out_doc = pymupdf.open()
    skew_applied = 0.0
    try:
        if len(src_doc) == 0:
            raise ValueError("Source PDF has no pages")
        # Page 1 preserved verbatim (digital text)
        out_doc.insert_pdf(src_doc, from_page=0, to_page=0)
        zoom = dpi / 72.0
        matrix = pymupdf.Matrix(zoom, zoom)
        for p_idx in range(1, len(src_doc)):
            src_page = src_doc[p_idx]
            pix = src_page.get_pixmap(matrix=matrix, alpha=False)
            pil_img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
            deg_img, skew = _apply_scan_effects(pil_img, level="mild", rng=rng)
            if p_idx == 1:
                skew_applied = skew
            buf = io.BytesIO()
            deg_img.save(buf, format="JPEG", quality=80)
            new_page = out_doc.new_page(width=src_page.rect.width, height=src_page.rect.height)
            new_page.insert_image(new_page.rect, stream=buf.getvalue())
        out_doc.save(str(output_pdf), deflate=True)
    finally:
        src_doc.close()
        out_doc.close()
    return skew_applied
