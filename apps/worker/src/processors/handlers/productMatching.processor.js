import { backfillOrgEmbeddings, matchQueriesHybrid } from '@supplysense/api/services/productMatching';
import { normalizeDescriptionKey } from '@supplysense/api/services/productMatchingFeedback';

/**
 * Real BullMQ worker processor for `product-matching` queue (Phase C Chunk 3).
 * Supports:
 * - `mode === 'embedding_backfill'`: computes & persists 384-dim `all-MiniLM-L6-v2`
 *   vectors for active org products missing embeddings (or all when `force: true`).
 * - `mode === 'batch_match'` (default when `queries` array present): runs hybrid
 *   semantic + attribute matching and upserts `ProductMatchCandidate` records.
 */
export function createProductMatchingProcessor({
  Product,
  ProductMatchCandidate = null,
  aiClient = null,
  logger = null,
}) {
  return async function handleProductMatching({ data, reportProgress }) {
    const organizationId = data?.organizationId;
    if (!organizationId) {
      const err = new Error('Missing organizationId in product-matching job payload');
      err.code = 'INVALID_JOB_PAYLOAD';
      throw err;
    }

    const mode = data.mode || (Array.isArray(data.queries) && data.queries.length > 0 ? 'batch_match' : 'embedding_backfill');

    if (mode === 'embedding_backfill') {
      await reportProgress(15, 'loading_catalog', 'Loading active catalog SKUs for embedding sync...');
      const stats = await backfillOrgEmbeddings({
        Product,
        aiClient,
        organizationId,
        force: Boolean(data.force),
        correlationId: data.correlationId || '',
        logger,
        onProgress: (pct, msg) => reportProgress(pct, 'embedding_skus', msg),
      });

      if (stats.engine === 'ai_matching_disabled') {
        return {
          status: 'awaiting_review',
          progress: 100,
          stage: 'ai_matching_disabled',
          safeMessage:
            'AI product matching service is not configured; deterministic conflict-safe matching stays active.',
        };
      }

      return {
        status: stats.failed > 0 && stats.embedded === 0 ? 'failed' : 'completed',
        progress: 100,
        stage: 'embeddings_synced',
        safeMessage: `Synced ${stats.embedded} SKU embedding(s) (${stats.skipped} already up-to-date, ${stats.failed} failed) via ${stats.modelName || 'all-MiniLM-L6-v2'}.`,
      };
    }

    const queries = Array.isArray(data.queries) ? data.queries : [];
    await reportProgress(25, 'matching_queries', `Matching ${queries.length} description(s) against catalog...`);
    const response = await matchQueriesHybrid({
      Product,
      aiClient,
      organizationId,
      queries,
      topK: data.topK || 5,
      minScore: data.minScore || 0,
      persistMissingEmbeddings: true,
      correlationId: data.correlationId || '',
      logger,
    });

    let upserted = 0;
    if (ProductMatchCandidate && typeof ProductMatchCandidate.findOneAndUpdate === 'function') {
      for (const qRes of response.results || []) {
        for (const cand of qRes.candidates || []) {
          const isPlausibleConflict =
            cand.attributeMatchStatus === 'conflict' &&
            ((cand.semanticSimilarity ?? 0) >= 0.45 || cand.tokenSimilarity >= 0.40 || cand.compositeScore >= 0.25);
          if (cand.compositeScore < 0.22 && !cand.attributeEvidence?.skuMatch && !isPlausibleConflict) {
            continue;
          }
          const normDesc = normalizeDescriptionKey(qRes.sourceDescription);
          await ProductMatchCandidate.findOneAndUpdate(
            {
              organizationId,
              normalizedDescription: normDesc,
              candidateProductId: cand.productId,
              decisionStatus: 'pending',
            },
            {
              $set: {
                sourceDescription: qRes.sourceDescription,
                normalizedDescription: normDesc,
                semanticSimilarity: cand.semanticSimilarity,
                tokenSimilarity: cand.tokenSimilarity,
                attributeScore: cand.attributeScore ?? 0,
                compositeScore: cand.compositeScore,
                modelProbability: cand.modelProbability ?? null,
                matchingEngine: response.matchingEngine,
                reasoning: cand.reasoning || '',
                attributeMatchStatus: cand.attributeMatchStatus,
                attributeEvidence: cand.attributeEvidence,
                matchClassification: cand.matchClassification,
              },
              $setOnInsert: {
                organizationId,
                candidateProductId: cand.productId,
                decisionStatus: 'pending',
              },
            },
            { upsert: true, new: true },
          );
          upserted += 1;
        }
      }
    }

    return {
      status: 'completed',
      progress: 100,
      stage: 'matching_completed',
      safeMessage: `Matched ${queries.length} description(s) (${upserted} candidate(s) stored) using ${response.matchingEngine}.`,
    };
  };
}
