"""OCR & layout evaluation metrics, CLI benchmark runner, and HTML inspector."""

from app.document_ai.evaluation.metrics import (
    DocumentEvalMetrics,
    character_error_rate,
    evaluate_document_result,
    token_bag_f1,
    word_error_rate,
)

__all__ = [
    "DocumentEvalMetrics",
    "character_error_rate",
    "evaluate_document_result",
    "token_bag_f1",
    "word_error_rate",
]
