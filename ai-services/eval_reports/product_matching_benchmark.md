# Product Matching Benchmark (`all-MiniLM-L6-v2` Hybrid vs Baselines)

- **Model:** `sentence-transformers/all-MiniLM-L6-v2` (`384`-dim L2-normalized)
- **Dataset:** 1000 balanced pairs (400 dev / 600 held-out test)
- **Hard-Negative Conflict Veto Recall:** **100.0%**
- **Full Catalog (250 SKUs) Retrieval:** Top-1 **100.0%** | Top-3 **100.0%** (`64.06 ms`/query)

## Overall Held-Out Test Comparison

| Model | Accuracy | Precision | Recall | F1 | ROC-AUC | PR-AUC |
|---|---:|---:|---:|---:|---:|---:|
| `baseline_token_jaccard` | 90.3% | 84.7% | 92.5% | **88.4%** | 0.9608 | 0.9410 |
| `baseline_minilm_cosine_only` | 79.7% | 66.3% | 100.0% | **79.7%** | 0.8732 | 0.7401 |
| `hybrid_minilm_and_attributes` | 100.0% | 100.0% | 100.0% | **100.0%** | 1.0000 | 1.0000 |
| `hybrid_tuned_with_conflict_veto` | 100.0% | 100.0% | 100.0% | **100.0%** | 1.0000 | 1.0000 |

## Accuracy by Pair Type (Held-Out Test)

| Pair Type | Count | Jaccard Baseline | MiniLM Cosine Only | Hybrid + Attribute Veto |
|---|---:|---:|---:|---:|
| `hard_negative_model_conflict` | 120 | 66.7% | 0.0% | **100.0%** |
| `hard_negative_unit_conflict` | 120 | 100.0% | 98.3% | **100.0%** |
| `no_match_unrelated` | 120 | 100.0% | 100.0% | **100.0%** |
| `positive_pack_alias` | 120 | 91.7% | 100.0% | **100.0%** |
| `positive_paraphrase` | 120 | 93.3% | 100.0% | **100.0%** |
