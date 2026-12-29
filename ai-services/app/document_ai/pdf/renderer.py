"""Safe PDF-page-to-RGB-array rasterizer with DPI and maximum dimension guards."""

from __future__ import annotations

import numpy as np
import pymupdf


def render_pdf_page_to_rgb(
    page: pymupdf.Page,
    *,
    dpi: int = 220,
    max_dim: int = 3200,
) -> np.ndarray:
    """Render a PyMuPDF page into an ``(H, W, 3)`` uint8 RGB NumPy array."""
    zoom = dpi / 72.0
    longest_pt = max(float(page.rect.width), float(page.rect.height), 1.0)
    if longest_pt * zoom > max_dim:
        zoom = max_dim / longest_pt

    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
    arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
    if pix.n == 4:
        return arr[:, :, :3].copy()
    if pix.n == 1:
        return np.repeat(arr, 3, axis=2)
    return arr.copy()
