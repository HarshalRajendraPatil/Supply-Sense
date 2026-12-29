"""Reading-order line clustering from word/box tokens using vertical overlap."""

from __future__ import annotations

import statistics

from app.schemas.document_ocr import BoundingBox, OcrLine, OcrToken


def _y_center(tok: OcrToken) -> float:
    return (tok.bbox.norm_y0 + tok.bbox.norm_y1) * 0.5


def _height(tok: OcrToken) -> float:
    return max(0.002, tok.bbox.norm_y1 - tok.bbox.norm_y0)


def _merge_bboxes(tokens: list[OcrToken], page_width: float, page_height: float) -> BoundingBox:
    return BoundingBox.from_abs(
        min(t.bbox.x0 for t in tokens),
        min(t.bbox.y0 for t in tokens),
        max(t.bbox.x1 for t in tokens),
        max(t.bbox.y1 for t in tokens),
        page_width,
        page_height,
    )


def cluster_tokens_into_lines(
    tokens: list[OcrToken],
    *,
    page: int,
    page_width: float,
    page_height: float,
) -> list[OcrLine]:
    """Group horizontally aligned tokens into top-to-bottom, left-to-right ``OcrLine`` rows."""
    if not tokens:
        return []

    sorted_tokens = sorted(tokens, key=lambda t: (_y_center(t), t.bbox.norm_x0))
    median_h = statistics.median(_height(t) for t in sorted_tokens)
    # Adaptive vertical tolerance handles both crisp PDF points and slightly noisy OCR boxes.
    y_tolerance = max(0.006, min(0.022, median_h * 0.6))

    clusters: list[list[OcrToken]] = []
    cluster_centers: list[float] = []

    for tok in sorted_tokens:
        cy = _y_center(tok)
        best_idx: int | None = None
        best_dist = y_tolerance
        # Check only the last few clusters since tokens are sorted by y_center.
        for idx in range(len(clusters) - 1, max(-1, len(clusters) - 6), -1):
            dist = abs(cy - cluster_centers[idx])
            if dist <= best_dist:
                best_dist = dist
                best_idx = idx

        if best_idx is None:
            clusters.append([tok])
            cluster_centers.append(cy)
        else:
            clusters[best_idx].append(tok)
            cluster_centers[best_idx] = statistics.mean(_y_center(t) for t in clusters[best_idx])

    # Sort clusters vertically and tokens within each cluster left-to-right.
    ordered_clusters = sorted(clusters, key=lambda grp: statistics.mean(_y_center(t) for t in grp))

    lines: list[OcrLine] = []
    for line_idx, grp in enumerate(ordered_clusters):
        row_tokens = sorted(grp, key=lambda t: t.bbox.norm_x0)
        text = " ".join(t.text for t in row_tokens).strip()
        if not text:
            continue
        avg_conf = sum(t.confidence for t in row_tokens) / len(row_tokens)
        fonts = [t.font_size for t in row_tokens if t.font_size is not None]
        avg_font = round(sum(fonts) / len(fonts), 2) if fonts else None
        lines.append(
            OcrLine(
                line_index=line_idx,
                page=page,
                text=text,
                bbox=_merge_bboxes(row_tokens, page_width, page_height),
                confidence=round(avg_conf, 4),
                avg_font_size=avg_font,
                tokens=row_tokens,
            )
        )
    return lines
