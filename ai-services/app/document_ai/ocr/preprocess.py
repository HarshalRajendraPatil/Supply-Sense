"""Image preprocessing for scanned invoices/receipts: EXIF fix, upscale, CLAHE, deskew, denoise."""

from __future__ import annotations

import io
from dataclasses import dataclass

import cv2
import numpy as np
from PIL import Image, ImageOps


@dataclass(frozen=True, slots=True)
class PreprocessedImage:
    """Result of preprocessing an RGB document image prior to OCR."""

    image_rgb: np.ndarray
    skew_angle_deg: float
    steps_applied: list[str]


# Explicit pixel ceiling to reject decompression-bomb images before allocating RGB buffers.
MAX_IMAGE_PIXELS = 40_000_000


def decode_image_bytes_to_rgb(raw_bytes: bytes) -> tuple[np.ndarray, bool]:
    """Decode PNG/JPEG bytes to RGB NumPy array while honoring EXIF orientation tags."""
    with Image.open(io.BytesIO(raw_bytes)) as img:
        if img.width <= 0 or img.height <= 0 or (img.width * img.height) > MAX_IMAGE_PIXELS:
            raise ValueError(
                f"Image dimensions {img.width}x{img.height} exceed max safe pixel limit ({MAX_IMAGE_PIXELS})"
            )
        exif = img.getexif()
        orientation = exif.get(274, 1) if exif else 1
        rotated = orientation != 1
        fixed = ImageOps.exif_transpose(img).convert("RGB")
        return np.asarray(fixed, dtype=np.uint8), rotated


def _estimate_skew_angle(gray: np.ndarray, *, max_skew_deg: float) -> float:
    """Estimate document rotation skew using horizontal projection variance search.

    Projection-profile scoring is far more robust to invoice borders and table lines
    than naive ``minAreaRect`` on cluttered backgrounds.
    """
    h, w = gray.shape
    scale = min(1.0, 900.0 / max(w, h, 1))
    small = cv2.resize(gray, (max(1, int(w * scale)), max(1, int(h * scale))), interpolation=cv2.INTER_AREA)

    # Adaptive threshold highlights dark text strokes against uneven lighting.
    binary = cv2.adaptiveThreshold(
        small,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY_INV,
        25,
        15,
    )

    # Suppress very long vertical rules so column dividers don't confuse horizontal row sharpness.
    kernel_w = max(8, small.shape[1] // 60)
    h_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (kernel_w, 1))
    eroded = cv2.morphologyEx(binary, cv2.MORPH_OPEN, h_kernel)
    target = eroded if np.count_nonzero(eroded) > 500 else binary

    sh, sw = target.shape
    center = (sw * 0.5, sh * 0.5)

    def score_angle(angle: float) -> float:
        mat = cv2.getRotationMatrix2D(center, angle, 1.0)
        rot = cv2.warpAffine(target, mat, (sw, sh), flags=cv2.INTER_NEAREST, borderValue=0)
        proj = rot.sum(axis=1, dtype=np.float64)
        # Variance of row-sum differences peaks sharply when text baselines are horizontal.
        return float(np.sum(np.diff(proj) ** 2))

    # Coarse sweep (0.5 deg step) followed by fine sweep (0.1 deg step) around best angle.
    coarse_angles = np.arange(-max_skew_deg, max_skew_deg + 0.01, 0.5)
    best_angle = max(coarse_angles, key=score_angle)
    fine_angles = np.arange(best_angle - 0.6, best_angle + 0.61, 0.1)
    fine_angles = fine_angles[(fine_angles >= -max_skew_deg) & (fine_angles <= max_skew_deg)]
    refined = max(fine_angles, key=score_angle)
    return round(float(refined), 2)


def _rotate_rgb(image_rgb: np.ndarray, angle_deg: float) -> np.ndarray:
    h, w = image_rgb.shape[:2]
    # Estimate paper background color from image borders so rotated corners blend smoothly.
    border_pixels = np.concatenate(
        [image_rgb[0, :], image_rgb[-1, :], image_rgb[:, 0], image_rgb[:, -1]],
        axis=0,
    )
    bg_color = tuple(int(v) for v in np.median(border_pixels, axis=0))
    mat = cv2.getRotationMatrix2D((w * 0.5, h * 0.5), angle_deg, 1.0)
    return cv2.warpAffine(
        image_rgb,
        mat,
        (w, h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=bg_color,
    )


def preprocess_image_for_ocr(
    image_rgb: np.ndarray,
    *,
    max_skew_deg: float = 12.0,
    min_long_side: int = 1800,
    max_long_side: int = 3200,
    exif_rotated: bool = False,
) -> PreprocessedImage:
    """Apply conservative, OCR-friendly preprocessing without destroying thin glyphs."""
    steps: list[str] = []
    if exif_rotated:
        steps.append("exif_transpose")

    working = image_rgb.copy()
    h, w = working.shape[:2]
    long_side = max(h, w)
    if long_side < min_long_side:
        scale = min(2.0, min_long_side / max(long_side, 1))
        working = cv2.resize(
            working,
            (round(w * scale), round(h * scale)),
            interpolation=cv2.INTER_CUBIC,
        )
        steps.append(f"upscale_{scale:.2f}x")
    elif long_side > max_long_side:
        scale = max_long_side / long_side
        working = cv2.resize(
            working,
            (round(w * scale), round(h * scale)),
            interpolation=cv2.INTER_AREA,
        )
        steps.append(f"downscale_{scale:.2f}x")

    gray = cv2.cvtColor(working, cv2.COLOR_RGB2GRAY)

    # Deskew when meaningful tilt (>= 0.3 deg) is detected.
    skew_deg = _estimate_skew_angle(gray, max_skew_deg=max_skew_deg)
    if abs(skew_deg) >= 0.3:
        working = _rotate_rgb(working, skew_deg)
        gray = cv2.cvtColor(working, cv2.COLOR_RGB2GRAY)
        steps.append(f"deskew_{skew_deg:+.2f}deg")

    # Gentle local contrast normalization on luminance channel (handles uneven scan lighting).
    contrast_std = float(np.std(gray))
    if contrast_std < 78.0:
        clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
        lab = cv2.cvtColor(working, cv2.COLOR_RGB2LAB)
        lab[:, :, 0] = clahe.apply(lab[:, :, 0])
        working = cv2.cvtColor(lab, cv2.COLOR_LAB2RGB)
        steps.append("clahe_contrast")

    # Light bilateral denoising preserves crisp character edges on noisy scans.
    lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    if lap_var > 2500.0:
        working = cv2.bilateralFilter(working, d=5, sigmaColor=30, sigmaSpace=30)
        steps.append("bilateral_denoise")

    return PreprocessedImage(
        image_rgb=working,
        skew_angle_deg=skew_deg,
        steps_applied=steps,
    )
