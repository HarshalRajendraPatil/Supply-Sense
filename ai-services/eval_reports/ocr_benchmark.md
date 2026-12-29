# Document OCR & Layout Extraction Benchmark Report

- **Documents evaluated:** 64 (synthetic multi-layout dataset)
- **Engines used:** pymupdf, rapidocr_ppocrv4_onnx, tabular_native
- **Preprocessing enabled:** True
- **Mean CER:** 2.65% | **Mean CER (no-space):** 0.07% | **Mean WER:** 25.88% | **Mean Token F1:** 85.66%
- **Critical Value Recall:** 100.00%
- **Table Row Recall:** 100.00% | **Table SKU Recall:** 100.00%
- **KV Key Recall:** 100.00%
- **Prompt-Injection Flag Recall:** 1.0
- **Latency:** p50 = 2597 ms, p95 = 4487 ms

## Metrics by Evaluation Tier

| Tier | Docs | Token F1 | CER (raw) | CER (no-space) | Critical Recall | Table Row Recall | Table SKU Recall | KV Recall | Skew Err (deg) | p50 ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `clean_digital` | 22 | 100.0% | 0.0% | 0.0% | 100.0% | 100.0% | 100.0% | 100.0% | — | 84 |
| `hybrid_mixed` | 5 | 88.8% | 2.1% | 0.1% | 100.0% | 100.0% | 100.0% | 100.0% | 0.02 | 3965 |
| `scan_heavy` | 11 | 77.6% | 4.8% | 0.1% | 100.0% | 100.0% | 100.0% | 100.0% | 0.03 | 3481 |
| `scan_mild` | 16 | 61.5% | 6.6% | 0.2% | 100.0% | 100.0% | 100.0% | 100.0% | 0.02 | 3928 |
| `tabular` | 10 | 100.0% | 0.0% | 0.0% | 100.0% | 100.0% | 100.0% | 100.0% | — | 1 |

## Metrics by Document Type

| Document Type | Docs | Token F1 | Critical Recall | Table Row Recall | KV Recall |
|---|---:|---:|---:|---:|---:|
| `delivery_receipt` | 16 | 92.8% | 100.0% | 100.0% | 100.0% |
| `invoice` | 16 | 89.1% | 100.0% | 100.0% | 100.0% |
| `purchase_order` | 16 | 91.9% | 100.0% | 100.0% | 100.0% |
| `quotation` | 16 | 69.0% | 100.0% | 100.0% | 100.0% |

## Preprocessing Ablation (Skewed/Noisy Scans)

| Tier | Mode | Token F1 | CER | Critical Recall |
|---|---|---:|---:|---:|
| `scan_heavy` | preprocessing_off | 62.9% | 32.9% | 100.0% |
| `scan_heavy` | preprocessing_on | 79.7% | 4.7% | 100.0% |
| `scan_mild` | preprocessing_off | 57.1% | 8.2% | 100.0% |
| `scan_mild` | preprocessing_on | 61.8% | 6.6% | 100.0% |
