"""Unit & API contract tests for Chunk 3: Hybrid Product Matching (`all-MiniLM-L6-v2`).

Uses a lightweight deterministic fake embedder for fast CI runs without downloading
weights, while also covering real attribute conflict vetoes, pack-alias parsing,
vector reuse, missing embedding backfill, fallback mode, and FastAPI auth.
"""

from __future__ import annotations

import numpy as np
from fastapi.testclient import TestClient

from app.core.config import AiServiceSettings
from app.main import create_app
from app.product_matching.attributes import evaluate_attributes, extract_numeric_specs
from app.product_matching.embedder import EmbedderUnavailableError
from app.product_matching.matcher import HybridProductMatcher
from app.product_matching.scoring import (
    DEFAULT_THRESHOLDS,
    build_match_reasoning,
    classify_match,
    compute_composite_score,
)
from app.product_matching.text_builder import (
    build_product_text,
    build_query_text,
    compute_token_similarity,
    extract_pack_quantity,
    strip_pack_tags,
)
from app.product_matching.trainer import (
    FEATURE_NAMES,
    train_logistic_reranker,
)
from app.schemas.product_matching import (
    CatalogProductInput,
    FeedbackTrainingSample,
    MatchQueryInput,
)


class _FakeEmbedder:
    """Deterministic unit-vector embedder mimicking semantic synonym clusters."""

    model_name = "fake-minilm-test"

    def __init__(self, *, fail: bool = False) -> None:
        self.fail = fail
        self.is_loaded = not fail
        self.embedding_dim = 4
        self.encoded_calls: list[list[str]] = []

    def _vector_for(self, text: str) -> np.ndarray:
        t = text.lower()
        # Four orthogonal semantic clusters: gloves, valve, sensor, box
        vec = np.array(
            [
                1.0 if any(k in t for k in ("glove", "nitrile", "hand protection")) else 0.05,
                1.0 if any(k in t for k in ("valve", "solenoid", "flow")) else 0.05,
                1.0 if any(k in t for k in ("sensor", "probe", "temperature", "pt-100", "pt100")) else 0.05,
                1.0 if any(k in t for k in ("corrugated", "carton", "shipping box")) else 0.05,
            ],
            dtype=np.float32,
        )
        return vec / np.linalg.norm(vec)

    def encode(self, texts: list[str]) -> np.ndarray:
        self.encoded_calls.append(list(texts))
        if self.fail:
            raise EmbedderUnavailableError("simulated offline weights")
        if not texts:
            return np.empty((0, self.embedding_dim), dtype=np.float32)
        return np.vstack([self._vector_for(t) for t in texts])


def test_pack_quantity_extraction_and_abbreviation_expansion() -> None:
    assert extract_pack_quantity("Corrugated Shipping Box 5-Ply [Pk/10]") == 10.0
    assert extract_pack_quantity("Nitrile Gloves XL (Box/100)") == 100.0
    assert extract_pack_quantity("M8 Bolt SS304 pack of 25") == 25.0
    assert extract_pack_quantity("PLC IO Module 16CH") is None

    assert strip_pack_tags("Shipping Box [Pk/10]") == "Shipping Box"
    p_text = build_product_text(
        CatalogProductInput(
            id="p1",
            sku="PLC-16",
            canonical_name="PLC IO 16CH HD",
            brand="Beck",
            model_number="BC-16",
            base_unit="pcs",
        )
    )
    assert "channel" in p_text.lower()
    assert "heavy duty" in p_text.lower()

    q_text = build_query_text(MatchQueryInput(description="16CH Blk Sensor [Box/5]"))
    assert "black" in q_text.lower()
    assert "box/5" not in q_text.lower()
    assert compute_token_similarity("Corrugated Box 5-Ply", "Corrugated Box 5-Ply [Pk/10]") > 0.85


def test_hard_negative_model_conflict_and_unit_conflict_veto() -> None:
    product = CatalogProductInput(
        id="prod-1",
        sku="SEN-TMP-220",
        canonical_name="Industrial Temperature Sensor 24V IP68",
        brand="AutoSens",
        model_number="VO-ELC500STD",
        base_unit="pcs",
    )

    # 1. Embedded conflicting model code (`PO-ELC737A` vs `VO-ELC500STD`)
    status_m, score_m, ev_m = evaluate_attributes(
        MatchQueryInput(description="Industrial Temperature Sensor PO-ELC737A", base_unit="pcs"),
        product,
    )
    assert status_m == "conflict"
    assert ev_m.model_conflict is True
    assert score_m < 0

    comp_m = compute_composite_score(
        semantic_similarity=0.95,
        token_similarity=0.90,
        attribute_score=score_m,
        attribute_status=status_m,
        thresholds=DEFAULT_THRESHOLDS,
    )
    cls_m = classify_match(
        composite_score=comp_m,
        semantic_similarity=0.95,
        attribute_status=status_m,
        evidence=ev_m,
    )
    assert comp_m <= DEFAULT_THRESHOLDS.possible_match - 0.08
    assert cls_m == "uncertain"
    assert "CONFLICT" in build_match_reasoning(
        semantic_similarity=0.95,
        token_similarity=0.90,
        attribute_status=status_m,
        evidence=ev_m,
    )

    # 2. Unit conflict (`roll` vs `pcs`)
    status_u, _score_u, ev_u = evaluate_attributes(
        MatchQueryInput(description="Industrial Temperature Sensor 24V", base_unit="roll"),
        product,
    )
    assert status_u == "conflict"
    assert ev_u.unit_conflict is True

    # 3. Critical numeric voltage conflict (`230V` vs `24V`)
    specs = extract_numeric_specs("Solenoid Valve 230V IP65 1/2\"")
    assert specs["voltage"] == {"230"}
    assert specs["ip_rating"] == {"ip65"}
    assert specs["pipe_size"] == {"1/2"}

    status_v, _score_v, ev_v = evaluate_attributes(
        MatchQueryInput(description="Industrial Temperature Sensor 230V IP68", base_unit="pcs"),
        product,
    )
    assert status_v == "conflict"
    assert any("voltage:230≠24" in s for s in ev_v.numeric_spec_conflicts)

    # 4. Unit alias (`pieces` == `pcs`) should MATCH, not conflict!
    status_ok, _score_ok, ev_ok = evaluate_attributes(
        MatchQueryInput(
            description="Temperature Probe Sensor 24V IP68 [Pk/10]",
            brand="AutoSens",
            model_number="VO-ELC500STD",
            base_unit="pieces",
        ),
        product,
    )
    assert status_ok == "matched"
    assert ev_ok.unit_match is True
    assert ev_ok.unit_conflict is False
    assert ev_ok.pack_quantity_detected == 10.0


def test_hybrid_matcher_reuses_embeddings_and_returns_missing_only() -> None:
    embedder = _FakeEmbedder()
    matcher = HybridProductMatcher(embedder=embedder)  # type: ignore[arg-type]

    pre_glove_vec = embedder._vector_for("nitrile glove").tolist()
    catalog = [
        CatalogProductInput(
            id="p-glove",
            sku="GLV-NIT-XL",
            canonical_name="Nitrile Safety Gloves XL",
            base_unit="box",
            embedding=pre_glove_vec,
        ),
        CatalogProductInput(
            id="p-valve",
            sku="VAL-SOL-12",
            canonical_name="Brass Solenoid Valve 1/2\"",
            base_unit="pcs",
            embedding=None,
        ),
    ]

    resp = matcher.match_batch(
        queries=[MatchQueryInput(query_id="q1", description="Rubber Hand Protection XL", base_unit="box")],
        catalog=catalog,
        top_k=2,
        include_missing_embeddings=True,
    )

    assert resp.matching_engine == "hybrid_minilm_v2_and_attributes"
    assert len(resp.missing_embeddings) == 1
    assert resp.missing_embeddings[0].product_id == "p-valve"
    assert len(resp.missing_embeddings[0].embedding) == 4
    # Second encode call should only embed the single missing catalog row
    assert len(embedder.encoded_calls) == 2
    assert len(embedder.encoded_calls[1]) == 1
    assert resp.results[0].candidates[0].sku == "GLV-NIT-XL"
    assert resp.results[0].candidates[0].semantic_similarity is not None
    assert resp.results[0].candidates[0].semantic_similarity > 0.95


def test_hybrid_matcher_graceful_fallback_when_embedder_unavailable() -> None:
    matcher = HybridProductMatcher(embedder=_FakeEmbedder(fail=True))  # type: ignore[arg-type]
    resp = matcher.match_batch(
        queries=[MatchQueryInput(description="Brass Solenoid Valve 1/2", base_unit="pcs")],
        catalog=[
            CatalogProductInput(
                id="p-valve",
                sku="VAL-SOL-12",
                canonical_name="Brass Solenoid Valve 1/2",
                base_unit="pcs",
            )
        ],
        top_k=1,
    )
    assert resp.matching_engine == "token_and_attributes_fallback"
    assert resp.results[0].candidates[0].semantic_similarity is None
    assert resp.results[0].candidates[0].sku == "VAL-SOL-12"
    assert resp.results[0].candidates[0].composite_score > 0.7


def test_product_matching_fastapi_endpoints_and_auth() -> None:
    settings = AiServiceSettings(
        env="test",
        service_token="unit-test-secret",
        require_service_token=True,
    )
    matcher = HybridProductMatcher(embedder=_FakeEmbedder())  # type: ignore[arg-type]
    app = create_app(settings=settings, product_matcher=matcher)

    with TestClient(app) as client:
        # Missing token -> 401
        r_unauth = client.post("/api/v1/product-matching/embed", json={"texts": ["gloves"]})
        assert r_unauth.status_code == 401

        headers = {"X-Service-Token": "unit-test-secret"}
        r_embed = client.post(
            "/api/v1/product-matching/embed",
            headers=headers,
            json={"texts": ["Nitrile gloves", "Brass solenoid valve"]},
        )
        assert r_embed.status_code == 200
        embed_body = r_embed.json()
        assert embed_body["embedding_dim"] == 4
        assert len(embed_body["embeddings"]) == 2

        r_match = client.post(
            "/api/v1/product-matching/match",
            headers=headers,
            json={
                "queries": [{"query_id": "line-1", "description": "Heat Probe PT-100"}],
                "catalog": [
                    {
                        "id": "p-sens",
                        "sku": "SEN-TMP-220",
                        "canonical_name": "Industrial Temperature Sensor PT100",
                        "base_unit": "pcs",
                    },
                    {
                        "id": "p-box",
                        "sku": "BOX-COR-L3",
                        "canonical_name": "Corrugated Shipping Box 5-Ply",
                        "base_unit": "pack",
                    },
                ],
                "top_k": 2,
                "include_missing_embeddings": True,
            },
        )
        assert r_match.status_code == 200
        body = r_match.json()
        assert body["matching_engine"] == "hybrid_minilm_v2_and_attributes"
        assert body["results"][0]["candidates"][0]["sku"] == "SEN-TMP-220"
        assert len(body["missing_embeddings"]) == 2

        r_ready = client.get("/ready")
        assert r_ready.json()["matching_model"] == "fake-minilm-test"
        assert r_ready.json()["matching_loaded"] is True


def test_stateless_reranker_training_and_conflict_veto_preserved() -> None:
    embedder = _FakeEmbedder()
    samples = [
        FeedbackTrainingSample(
            label=1, semantic_similarity=0.88, token_similarity=0.65, attribute_score=0.2,
            sku_match=0, model_match=1, model_conflict=0, brand_match=1, unit_match=1, unit_conflict=0,
        ),
        FeedbackTrainingSample(
            label=1, semantic_similarity=0.82, token_similarity=0.50, attribute_score=0.1,
            sku_match=0, model_match=0, model_conflict=0, brand_match=1, unit_match=1, unit_conflict=0,
        ),
        FeedbackTrainingSample(
            label=1, semantic_similarity=0.92, token_similarity=0.80, attribute_score=0.35,
            sku_match=1, model_match=0, model_conflict=0, brand_match=0, unit_match=1, unit_conflict=0,
        ),
        FeedbackTrainingSample(
            label=0, semantic_similarity=0.90, token_similarity=0.75, attribute_score=-0.45,
            sku_match=0, model_match=0, model_conflict=1, brand_match=0, unit_match=1, unit_conflict=0,
        ),
        FeedbackTrainingSample(
            label=0, semantic_similarity=0.85, token_similarity=0.70, attribute_score=-0.40,
            sku_match=0, model_match=0, model_conflict=0, brand_match=0, unit_match=0, unit_conflict=1,
        ),
        FeedbackTrainingSample(
            label=0, semantic_similarity=0.25, token_similarity=0.15, attribute_score=0.0,
            sku_match=0, model_match=0, model_conflict=0, brand_match=0, unit_match=0, unit_conflict=0,
        ),
    ]

    trained = train_logistic_reranker(
        feedback_samples=samples,
        embedder=embedder,  # type: ignore[arg-type]
        pairs_csv=None,
        include_synthetic_prior=False,
    )
    assert trained.feedback_count == 6
    assert trained.positive_count == 3
    assert trained.negative_count == 3
    assert trained.reranker_weights.feature_names == list(FEATURE_NAMES)
    assert len(trained.reranker_weights.coef) == len(FEATURE_NAMES)
    assert trained.metrics["feedback_fit_accuracy"] == 1.0
    assert "cv_f1" in trained.metrics

    # Apply trained reranker weights: conflict item MUST remain capped <= 0.44 and uncertain!
    matcher = HybridProductMatcher(embedder=embedder)  # type: ignore[arg-type]
    resp = matcher.match_batch(
        queries=[MatchQueryInput(description="Temperature Sensor 230V", base_unit="pcs")],
        catalog=[
            CatalogProductInput(
                id="p-sen",
                sku="SEN-TMP-220",
                canonical_name="Temperature Sensor 24V",
                base_unit="pcs",
            )
        ],
        reranker=trained.reranker_weights,
    )
    cand = resp.results[0].candidates[0]
    assert cand.model_probability is not None
    assert cand.attribute_match_status == "conflict"
    assert cand.composite_score <= DEFAULT_THRESHOLDS.possible_match - 0.08
    assert cand.match_classification == "uncertain"
    assert "ML " in cand.reasoning

    # Verify FastAPI /train endpoint enforces service token
    settings = AiServiceSettings(env="test", service_token="train-secret", require_service_token=True)
    app = create_app(settings=settings, product_matcher=matcher)
    with TestClient(app) as client:
        assert client.post("/api/v1/product-matching/train", json={"feedback_samples": [s.model_dump() for s in samples]}).status_code == 401
        r = client.post(
            "/api/v1/product-matching/train",
            headers={"X-Service-Token": "train-secret"},
            json={"feedback_samples": [s.model_dump() for s in samples], "include_synthetic_prior": False},
        )
        assert r.status_code == 200
        assert r.json()["model_type"] == "logistic_reranker_v1"
        assert len(r.json()["reranker_weights"]["coef"]) == len(FEATURE_NAMES)


def test_product_specifications_participate_in_numeric_conflict_veto() -> None:
    status, _score, evidence = evaluate_attributes(
        MatchQueryInput(description="Enclosure Cooling Fan 230V", base_unit="unit"),
        CatalogProductInput(
            id="p-fan",
            sku="FAN-ENC-120",
            canonical_name="Enclosure Cooling Fan",
            description="Axial cabinet fan",
            specifications={"voltage": "24V", "ipRating": "IP68"},
            base_unit="unit",
        ),
    )
    assert status == "conflict"
    assert any("voltage:230≠24" in item for item in evidence.numeric_spec_conflicts)
