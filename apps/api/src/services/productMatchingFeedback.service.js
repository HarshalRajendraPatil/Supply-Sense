/**
 * Tenant-scoped Product Matching Feedback & Active-Learning service.
 *
 * Responsibilities:
 * - Normalizes descriptions consistently for grouping sibling candidates & alias lookup.
 * - Atomically decides a candidate row, deletes all OTHER `pending` sibling rows for
 *   the same description, and writes clean positive/negative labels to `ProductMatchFeedback`.
 * - Loads per-organization feedback maps (confirmed aliases + rejected pairs) and
 *   stateless trained `LogisticRegression` reranker weights from `ProductMatchModelState`.
 * - Triggers stateless Python retraining via `aiClient.trainProductMatcher()`.
 */

export function normalizeDescriptionKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 400);
}

export function extractMatchFeaturesFromCandidate(candidate = {}) {
  const ev = candidate.attributeEvidence || {};
  const attrScore = Number(candidate.attributeScore);
  const specConflicts = Array.isArray(ev.numericSpecConflicts)
    ? ev.numericSpecConflicts.length
    : Array.isArray(ev.specConflicts)
      ? ev.specConflicts.length
      : 0;
  return {
    semanticSimilarity: Number(candidate.semanticSimilarity ?? 0),
    tokenSimilarity: Number(candidate.tokenSimilarity ?? 0),
    attributeScore: Number.isFinite(attrScore) ? attrScore : 0,
    skuMatch: ev.skuMatch ? 1 : 0,
    modelMatch: ev.modelMatch ? 1 : 0,
    modelConflict: ev.modelConflict ? 1 : 0,
    brandMatch: ev.brandMatch ? 1 : 0,
    unitMatch: ev.unitMatch ? 1 : 0,
    unitConflict: ev.unitConflict ? 1 : 0,
    numericSpecConflictCount: specConflicts,
  };
}

export function toPythonRerankerPayload(modelState) {
  if (
    !modelState ||
    !Array.isArray(modelState.coef) ||
    modelState.coef.length === 0 ||
    !Array.isArray(modelState.featureNames) ||
    modelState.featureNames.length !== modelState.coef.length
  ) {
    return null;
  }
  return {
    feature_names: modelState.featureNames,
    coef: modelState.coef,
    intercept: Number(modelState.intercept || 0),
    scaler_mean: modelState.scalerMean || [],
    scaler_scale: modelState.scalerScale || [],
    version: Number(modelState.version || 1),
    feedback_count: Number(modelState.feedbackCount || 0),
  };
}

async function upsertFeedback(
  ProductMatchFeedback,
  {
    organizationId,
    sourceDescription,
    productId,
    sku = '',
    label,
    sourceDecision,
    features,
    reviewedByUserId = null,
    session = null,
  },
) {
  if (!ProductMatchFeedback || !productId || !sourceDescription) return;
  const normalizedDescription = normalizeDescriptionKey(sourceDescription);
  if (!normalizedDescription) return;
  const opts = { upsert: true, new: true, ...(session ? { session } : {}) };
  await ProductMatchFeedback.findOneAndUpdate(
    { organizationId, normalizedDescription, productId },
    {
      $set: {
        sourceDescription: String(sourceDescription).trim().slice(0, 400),
        normalizedDescription,
        sku: String(sku || '').slice(0, 80),
        label,
        sourceDecision,
        features,
        reviewedByUserId,
        reviewedAt: new Date(),
      },
    },
    opts,
  );
}

/**
 * Deletes all OTHER `pending` sibling candidate rows for the same org + description.
 * Matches both `normalizedDescription` and legacy rows storing only `sourceDescription`.
 */
export async function removePendingSiblingCandidates({
  ProductMatchCandidate,
  organizationId,
  candidateId,
  sourceDescription,
  session = null,
}) {
  const norm = normalizeDescriptionKey(sourceDescription);
  const filter = {
    organizationId,
    _id: { $ne: candidateId },
    decisionStatus: 'pending',
    $or: [
      ...(norm ? [{ normalizedDescription: norm }] : []),
      { sourceDescription },
    ],
  };
  const opts = session ? { session } : {};
  const del = await ProductMatchCandidate.deleteMany(filter, opts);
  return Number(del?.deletedCount || 0);
}

/**
 * Records explicit human feedback labels derived from Confirm / Correct / Reject.
 */
export async function recordDecisionFeedback({
  ProductMatchFeedback,
  Product = null,
  organizationId,
  candidate,
  decision,
  correctedProductId = null,
  reviewedByUserId = null,
  session = null,
}) {
  if (!ProductMatchFeedback || !candidate) return;
  const sourceDescription = candidate.sourceDescription;
  const baseFeatures = extractMatchFeaturesFromCandidate(candidate);

  const loadSku = async (pid) => {
    if (!pid || !Product || typeof Product.findOne !== 'function') return '';
    const query = Product.findOne({ _id: pid, organizationId }).select('sku');
    const doc = session && typeof query.session === 'function'
      ? await query.session(session).lean()
      : await query.lean();
    return doc?.sku || '';
  };

  if (decision === 'confirmed') {
    const sku = await loadSku(candidate.candidateProductId);
    await upsertFeedback(ProductMatchFeedback, {
      organizationId,
      sourceDescription,
      productId: candidate.candidateProductId,
      sku,
      label: 1,
      sourceDecision: 'confirmed',
      features: baseFeatures,
      reviewedByUserId,
      session,
    });
    return;
  }

  if (decision === 'rejected') {
    const sku = await loadSku(candidate.candidateProductId);
    await upsertFeedback(ProductMatchFeedback, {
      organizationId,
      sourceDescription,
      productId: candidate.candidateProductId,
      sku,
      label: 0,
      sourceDecision: 'rejected',
      features: baseFeatures,
      reviewedByUserId,
      session,
    });
    return;
  }

  if (decision === 'corrected' && correctedProductId) {
    const isDifferent = String(correctedProductId) !== String(candidate.candidateProductId);
    const [rightSku, wrongSku] = await Promise.all([
      loadSku(correctedProductId),
      isDifferent ? loadSku(candidate.candidateProductId) : Promise.resolve(''),
    ]);

    if (isDifferent) {
      await upsertFeedback(ProductMatchFeedback, {
        organizationId,
        sourceDescription,
        productId: candidate.candidateProductId,
        sku: wrongSku,
        label: 0,
        sourceDecision: 'rejected_by_correction',
        features: baseFeatures,
        reviewedByUserId,
        session,
      });
    }

    // Positive corrected target inherits text context features with conflict flags cleared
    await upsertFeedback(ProductMatchFeedback, {
      organizationId,
      sourceDescription,
      productId: correctedProductId,
      sku: rightSku,
      label: 1,
      sourceDecision: 'corrected',
      features: {
        ...baseFeatures,
        modelConflict: 0,
        unitConflict: 0,
        numericSpecConflictCount: 0,
      },
      reviewedByUserId,
      session,
    });
  }
}

/**
 * Silently captures confirmed line-item mappings from approved Invoices, POs, Quotations,
 * and Delivery Receipts so real procurement approvals continuously train the matcher.
 */
export async function recordDocumentApprovalFeedback({
  ProductMatchFeedback,
  Product = null,
  organizationId,
  lineItems = [],
  reviewedByUserId = null,
  session = null,
}) {
  if (!ProductMatchFeedback || !Array.isArray(lineItems) || lineItems.length === 0) return;

  for (const line of lineItems) {
    const desc = String(line?.description || '').trim();
    if (!line?.productId || desc.length < 3) continue;
    let sku = line.extractedSku || '';
    if (!sku && Product && typeof Product.findOne === 'function') {
      const q = Product.findOne({ _id: line.productId, organizationId }).select('sku');
      const prod = session && typeof q.session === 'function' ? await q.session(session).lean() : await q.lean();
      sku = prod?.sku || '';
    }
    const conf = Number(line.matchConfidence ?? line.confidence ?? 0.8);
    await upsertFeedback(ProductMatchFeedback, {
      organizationId,
      sourceDescription: desc,
      productId: line.productId,
      sku,
      label: 1,
      sourceDecision: 'document_approved',
      features: {
        semanticSimilarity: Number(line.semanticSimilarity ?? conf),
        tokenSimilarity: Number(conf),
        attributeScore: 0.1,
        skuMatch: line.matchMethod === 'sku' || line.matchMethod === 'supplier_sku' ? 1 : 0,
        modelMatch: 0,
        modelConflict: 0,
        brandMatch: 0,
        unitMatch: 1,
        unitConflict: 0,
        numericSpecConflictCount: 0,
      },
      reviewedByUserId,
      session,
    });
  }
}

/**
 * Loads org-scoped feedback lookup maps (`positiveByDesc`, `rejectedKeys`) + active trained model.
 */
export async function loadOrgFeedbackContext({
  ProductMatchFeedback,
  ProductMatchModelState,
  organizationId,
  descriptions = [],
}) {
  const normKeys = [...new Set(descriptions.map(normalizeDescriptionKey).filter(Boolean))];
  const [feedbackRows, modelState] = await Promise.all([
    normKeys.length && typeof ProductMatchFeedback?.find === 'function'
      ? ProductMatchFeedback.find({
          organizationId,
          normalizedDescription: { $in: normKeys },
        })
          .sort({ reviewedAt: -1 })
          .lean()
      : Promise.resolve([]),
    typeof ProductMatchModelState?.findOne === 'function'
      ? ProductMatchModelState.findOne({ organizationId }).lean()
      : Promise.resolve(null),
  ]);

  const positiveByDesc = new Map();
  const rejectedKeys = new Set();
  for (const row of feedbackRows) {
    const pid = String(row.productId);
    const key = row.normalizedDescription;
    if (row.label === 1 && !positiveByDesc.has(key)) {
      positiveByDesc.set(key, {
        productId: pid,
        sku: row.sku || '',
        sourceDecision: row.sourceDecision,
      });
    } else if (row.label === 0) {
      rejectedKeys.add(`${key}::${pid}`);
    }
  }

  return {
    positiveByDesc,
    rejectedKeys,
    modelState,
    rerankerPayload: toPythonRerankerPayload(modelState),
  };
}

/**
 * Returns compact training stats for the Match Candidates UI badge.
 */
export async function getOrgTrainingStats({
  ProductMatchFeedback,
  ProductMatchModelState,
  organizationId,
}) {
  const [positiveCount, negativeCount, modelState] = await Promise.all([
    typeof ProductMatchFeedback?.countDocuments === 'function'
      ? ProductMatchFeedback.countDocuments({ organizationId, label: 1 })
      : Promise.resolve(0),
    typeof ProductMatchFeedback?.countDocuments === 'function'
      ? ProductMatchFeedback.countDocuments({ organizationId, label: 0 })
      : Promise.resolve(0),
    typeof ProductMatchModelState?.findOne === 'function'
      ? ProductMatchModelState.findOne({ organizationId }).lean()
      : Promise.resolve(null),
  ]);

  return {
    feedbackCount: positiveCount + negativeCount,
    positiveCount,
    negativeCount,
    model: modelState
      ? {
          version: modelState.version,
          modelType: modelState.modelType,
          feedbackCount: modelState.feedbackCount,
          baselineRowsUsed: modelState.baselineRowsUsed,
          metrics: modelState.metrics || {},
          trainedAt: modelState.trainedAt,
        }
      : null,
  };
}

/**
 * Calls the stateless Python FastAPI `/train` endpoint with org feedback samples and
 * persists the returned calibrated logistic reranker weights in `ProductMatchModelState`.
 */
export async function retrainOrgRerankerModel({
  ProductMatchFeedback,
  ProductMatchModelState,
  aiClient,
  organizationId,
  trainedByUserId = null,
  includeSyntheticPrior = true,
  correlationId = '',
  timeoutMs = null,
  logger = null,
}) {
  if (!aiClient || typeof aiClient.trainProductMatcher !== 'function' || !aiClient.isMatchingEnabled?.()) {
    return { trained: false, reason: 'ai_matching_disabled' };
  }

  const rows = await ProductMatchFeedback.find({ organizationId })
    .sort({ reviewedAt: -1 })
    .limit(2000)
    .lean();

  if (rows.length === 0) {
    return { trained: false, reason: 'no_feedback_yet' };
  }

  const feedbackSamples = rows.map((r) => ({
    label: r.label === 1 ? 1 : 0,
    semantic_similarity: Number(r.features?.semanticSimilarity ?? 0),
    token_similarity: Number(r.features?.tokenSimilarity ?? 0),
    attribute_score: Number(r.features?.attributeScore ?? 0),
    sku_match: Number(r.features?.skuMatch ?? 0),
    model_match: Number(r.features?.modelMatch ?? 0),
    model_conflict: Number(r.features?.modelConflict ?? 0),
    brand_match: Number(r.features?.brandMatch ?? 0),
    unit_match: Number(r.features?.unitMatch ?? 0),
    unit_conflict: Number(r.features?.unitConflict ?? 0),
    numeric_spec_conflict_count: Number(r.features?.numericSpecConflictCount ?? 0),
    weight: r.sourceDecision === 'document_approved' ? 2.5 : 4.0,
  }));

  try {
    const trainedRes = await aiClient.trainProductMatcher({
      feedbackSamples,
      includeSyntheticPrior,
      correlationId,
      timeoutMs,
    });

    // Atomic `$inc` prevents version races under concurrent Confirm/Approve requests.
    const saved = await ProductMatchModelState.findOneAndUpdate(
      { organizationId },
      {
        $inc: { version: 1 },
        $set: {
          modelType: trainedRes.modelType || 'logistic_reranker_v1',
          featureNames: trainedRes.rerankerWeights.featureNames,
          coef: trainedRes.rerankerWeights.coef,
          intercept: trainedRes.rerankerWeights.intercept,
          scalerMean: trainedRes.rerankerWeights.scalerMean,
          scalerScale: trainedRes.rerankerWeights.scalerScale,
          feedbackCount: trainedRes.feedbackCount,
          positiveCount: trainedRes.positiveCount,
          negativeCount: trainedRes.negativeCount,
          baselineRowsUsed: trainedRes.baselineRowsUsed,
          metrics: trainedRes.metrics,
          trainedByUserId,
          trainedAt: new Date(),
        },
      },
      { upsert: true, new: true },
    ).lean();

    return {
      trained: true,
      model: {
        version: saved.version,
        modelType: saved.modelType,
        feedbackCount: saved.feedbackCount,
        positiveCount: saved.positiveCount,
        negativeCount: saved.negativeCount,
        baselineRowsUsed: saved.baselineRowsUsed,
        metrics: saved.metrics,
        trainedAt: saved.trainedAt,
      },
    };
  } catch (err) {
    logger?.warn(
      { organizationId: String(organizationId), errorCode: err?.code, message: err?.message },
      'Product matcher retraining skipped',
    );
    return { trained: false, reason: err?.code || 'retrain_failed' };
  }
}
