import {
  Delivery,
  InventoryBalance,
  InventoryMovement,
  Invoice,
  ProcurementRecommendation,
  Product,
  ProductMatchCandidate,
  ProductMatchFeedback,
  ProductMatchModelState,
  PurchaseOrder,
  SalesHistory,
  Supplier,
  SupplierProduct,
} from '../../database/models/index.js';
import { withTransaction } from '../../database/connection.js';
import { badRequest, conflict, notFound } from '../../utils/AppError.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { matchQueriesHybrid } from '../../services/productMatching.service.js';
import {
  loadOrgFeedbackContext,
  normalizeDescriptionKey,
  recordDecisionFeedback,
  removePendingSiblingCandidates,
  retrainOrgRerankerModel,
} from '../../services/productMatchingFeedback.service.js';

/**
 * Hybrid semantic (`all-MiniLM-L6-v2`) + token + structured-attribute product matcher,
 * enhanced with per-organization human feedback (alias boost + negative suppression +
 * stateless calibrated LogisticRegression reranker weights).
 */
export async function findAndStoreMatchCandidates({
  organizationId,
  description,
  sku = '',
  brand = '',
  modelNumber = '',
  baseUnit = '',
  packQuantity = undefined,
  minScore = 0,
  limit = 5,
  aiClient = null,
  correlationId = '',
  logger = null,
}) {
  const normDesc = normalizeDescriptionKey(description);
  const feedbackCtx = await loadOrgFeedbackContext({
    ProductMatchFeedback,
    ProductMatchModelState,
    organizationId,
    descriptions: [description],
  });

  const response = await matchQueriesHybrid({
    Product,
    aiClient,
    organizationId,
    queries: [
      {
        queryId: 'match-1',
        description,
        sku,
        brand,
        modelNumber,
        baseUnit,
        packQuantity: packQuantity ?? null,
      },
    ],
    topK: limit,
    minScore,
    reranker: feedbackCtx.rerankerPayload,
    persistMissingEmbeddings: true,
    correlationId,
    logger,
  });

  const rawRanked = response.results?.[0]?.candidates || [];
  const positiveHint = feedbackCtx.positiveByDesc.get(normDesc) || null;

  // Apply tenant-scoped online feedback (NEVER overrides a hard model/unit/numeric-spec conflict)
  const ranked = rawRanked.map((entry) => {
    const pid = String(entry.productId);
    const isRejected = feedbackCtx.rejectedKeys.has(`${normDesc}::${pid}`);
    const isConfirmedPositive = positiveHint && String(positiveHint.productId) === pid;
    const hasHardConflict = entry.attributeMatchStatus === 'conflict';

    if (isConfirmedPositive && !hasHardConflict) {
      return {
        ...entry,
        compositeScore: Number(Math.max(entry.compositeScore || 0, 0.94).toFixed(4)),
        matchClassification: 'high_confidence',
        reasoning: `${entry.reasoning ? `${entry.reasoning} · ` : ''}Learned from prior ${positiveHint.sourceDecision}`,
      };
    }
    if (isRejected) {
      return {
        ...entry,
        compositeScore: Number(Math.min(entry.compositeScore || 0, 0.30).toFixed(4)),
        matchClassification: 'no_match',
        reasoning: `${entry.reasoning ? `${entry.reasoning} · ` : ''}Previously rejected`,
      };
    }
    return entry;
  });

  ranked.sort((a, b) => {
    if (a.matchClassification === 'high_confidence' && b.matchClassification !== 'high_confidence') return -1;
    if (b.matchClassification === 'high_confidence' && a.matchClassification !== 'high_confidence') return 1;
    if (a.attributeMatchStatus !== 'conflict' && b.attributeMatchStatus === 'conflict') return -1;
    if (b.attributeMatchStatus !== 'conflict' && a.attributeMatchStatus === 'conflict') return 1;
    return b.compositeScore - a.compositeScore;
  });

  const productIds = ranked.map((c) => c.productId).filter(Boolean);
  const products = productIds.length
    ? await Product.find({ _id: { $in: productIds }, organizationId })
        .select('sku canonicalName brand modelNumber baseUnit specifications category')
        .lean()
    : [];
  const productMap = new Map(products.map((p) => [String(p._id), p]));

  const created = [];
  for (const entry of ranked) {
    const prod = productMap.get(String(entry.productId));
    if (!prod) continue;
    // Skip ultra-low unrelated noise unless SKU matched or it is a plausible conflict
    const isPlausibleConflict =
      entry.attributeMatchStatus === 'conflict' &&
      ((entry.semanticSimilarity ?? 0) >= 0.45 || entry.tokenSimilarity >= 0.40 || entry.compositeScore >= 0.25);
    if (
      entry.compositeScore < 0.22 &&
      !entry.attributeEvidence?.skuMatch &&
      !isPlausibleConflict
    ) {
      continue;
    }

    const candidate = await ProductMatchCandidate.findOneAndUpdate(
      {
        organizationId,
        normalizedDescription: normDesc,
        candidateProductId: prod._id,
        decisionStatus: 'pending',
      },
      {
        $set: {
          sourceDescription: description,
          normalizedDescription: normDesc,
          semanticSimilarity: entry.semanticSimilarity,
          tokenSimilarity: entry.tokenSimilarity,
          attributeScore: entry.attributeScore ?? 0,
          compositeScore: entry.compositeScore,
          modelProbability: entry.modelProbability ?? null,
          matchingEngine: response.matchingEngine,
          reasoning: entry.reasoning || '',
          attributeMatchStatus: entry.attributeMatchStatus,
          attributeEvidence: entry.attributeEvidence,
          matchClassification: entry.matchClassification,
        },
        $setOnInsert: {
          organizationId,
          candidateProductId: prod._id,
          decisionStatus: 'pending',
        },
      },
      { upsert: true, new: true },
    ).lean();

    created.push({
      id: String(candidate._id),
      sourceDescription: candidate.sourceDescription,
      semanticSimilarity: entry.semanticSimilarity,
      tokenSimilarity: entry.tokenSimilarity,
      attributeScore: entry.attributeScore ?? 0,
      compositeScore: entry.compositeScore,
      modelProbability: entry.modelProbability ?? null,
      matchingEngine: response.matchingEngine,
      reasoning: entry.reasoning || '',
      attributeMatchStatus: entry.attributeMatchStatus,
      attributeEvidence: entry.attributeEvidence,
      matchClassification: entry.matchClassification,
      decisionStatus: candidate.decisionStatus,
      candidateProduct: { ...prod, id: String(prod._id) },
    });
  }

  return {
    matchingEngine: response.matchingEngine,
    modelName: response.modelName,
    modelVersion: feedbackCtx.modelState?.version || null,
    embeddingDim: response.embeddingDim,
    processingMs: response.processingMs,
    candidates: created,
  };
}

/**
 * Atomically resolves one match candidate row (`confirmed` | `corrected` | `rejected`),
 * removes ALL other `pending` sibling rows for the same description, records clean
 * positive/negative feedback labels, and triggers stateless reranker retraining.
 */
export async function decideMatchCandidate({
  organizationId,
  userId,
  matchId,
  decision,
  candidateProductId = null,
  reviewReason = '',
  aiClient = null,
  correlationId = '',
  logger = null,
}) {
  if (decision === 'corrected' && !candidateProductId) {
    throw badRequest('Please select the correct canonical SKU when correcting a match', 'MISSING_CORRECTED_PRODUCT');
  }

  const txResult = await withTransaction(async (session) => {
    const candidate = await ProductMatchCandidate.findOne({
      _id: matchId,
      organizationId,
    }).session(session);
    if (!candidate) throw notFound('Product match candidate not found');

    if (candidate.decisionStatus !== 'pending') {
      throw conflict(
        `This match candidate has already been reviewed (${candidate.decisionStatus}).`,
        'MATCH_ALREADY_DECIDED',
      );
    }

    let correctedTarget = null;
    if (candidateProductId) {
      correctedTarget = await Product.findOne({
        _id: candidateProductId,
        organizationId,
      })
        .session(session)
        .lean();
      if (!correctedTarget) throw notFound('Corrected product not found in organization');
      candidate.correctedProductId = correctedTarget._id;
    }

    candidate.decisionStatus = decision;
    candidate.normalizedDescription =
      candidate.normalizedDescription || normalizeDescriptionKey(candidate.sourceDescription);
    candidate.reviewedByUserId = userId;
    candidate.reviewedAt = new Date();
    candidate.reviewReason = reviewReason || '';
    await candidate.save({ session });

    const removedSiblings = await removePendingSiblingCandidates({
      ProductMatchCandidate,
      organizationId,
      candidateId: candidate._id,
      sourceDescription: candidate.sourceDescription,
      session,
    });

    await recordDecisionFeedback({
      ProductMatchFeedback,
      Product,
      organizationId,
      candidate,
      decision,
      correctedProductId: correctedTarget?._id || null,
      reviewedByUserId: userId,
      session,
    });

    await recordAuditLog(
      {
        organizationId,
        userId,
        entityType: 'product_match',
        entityId: String(candidate._id),
        action: `match_${decision}`,
        afterState: {
          decision,
          sourceDescription: candidate.sourceDescription,
          candidateProductId: String(candidate.candidateProductId),
          correctedProductId: correctedTarget ? String(correctedTarget._id) : null,
          removedSiblings,
        },
        correlationId,
      },
      session,
    );

    return {
      candidate: { ...candidate.toObject(), id: String(candidate._id) },
      removedSiblings,
    };
  });

  // Immediately retrain the org's stateless calibrated reranker with a capped timeout
  // so interactive Confirm/Correct/Reject requests stay snappy if FastAPI is slow.
  const retraining = aiClient
    ? await retrainOrgRerankerModel({
        ProductMatchFeedback,
        ProductMatchModelState,
        aiClient,
        organizationId,
        trainedByUserId: userId,
        includeSyntheticPrior: true,
        correlationId,
        timeoutMs: 8000,
        logger,
      })
    : { trained: false, reason: 'ai_client_not_provided' };

  return { ...txResult, retraining };
}

/**
 * Merges a source canonical product into a target product inside a MongoDB transaction.
 * Preserves audit history per PRD Section 5.4.3 (FR-014).
 */
export async function mergeCanonicalProducts({
  organizationId,
  userId,
  sourceProductId,
  targetProductId,
  reason,
  correlationId,
}) {
  if (sourceProductId === targetProductId) {
    throw badRequest('Source and target product must be different', 'SAME_PRODUCT_MERGE');
  }

  return withTransaction(async (session) => {
    const [source, target] = await Promise.all([
      Product.findOne({ _id: sourceProductId, organizationId, status: 'active' }).session(session),
      Product.findOne({ _id: targetProductId, organizationId, status: 'active' }).session(session),
    ]);

    if (!source) throw notFound('Active source product not found');
    if (!target) throw notFound('Active target product not found');

    const sourceSupplierOffers = await SupplierProduct.find({
      organizationId,
      productId: source._id,
    }).session(session);

    let offersMoved = 0;
    for (const offer of sourceSupplierOffers) {
      const existingTargetOffer = await SupplierProduct.findOne({
        organizationId,
        supplierId: offer.supplierId,
        productId: target._id,
      }).session(session);

      if (!existingTargetOffer) {
        offer.productId = target._id;
        await offer.save({ session });
        offersMoved += 1;
      } else {
        // Preserve preferred flag and lower unit price (when currencies match)
        let targetChanged = false;
        if (offer.isPreferred && !existingTargetOffer.isPreferred) {
          existingTargetOffer.isPreferred = true;
          targetChanged = true;
        }
        if (
          offer.currency === existingTargetOffer.currency &&
          offer.normalizedUnitPriceMinor < existingTargetOffer.normalizedUnitPriceMinor
        ) {
          existingTargetOffer.normalizedUnitPriceMinor = offer.normalizedUnitPriceMinor;
          existingTargetOffer.lastKnownPriceMinor = offer.lastKnownPriceMinor;
          existingTargetOffer.quotedUnit = offer.quotedUnit;
          existingTargetOffer.packQuantity = offer.packQuantity;
          targetChanged = true;
        }
        if (targetChanged) await existingTargetOffer.save({ session });
        await SupplierProduct.deleteOne({ _id: offer._id }).session(session);
      }
    }

    const sourceBalances = await InventoryBalance.find({
      organizationId,
      productId: source._id,
    }).session(session);

    let balancesMerged = 0;
    for (const balance of sourceBalances) {
      const targetBalance = await InventoryBalance.findOne({
        organizationId,
        warehouseId: balance.warehouseId,
        productId: target._id,
      }).session(session);

      if (targetBalance) {
        targetBalance.onHandQuantity = Number((targetBalance.onHandQuantity + balance.onHandQuantity).toFixed(4));
        targetBalance.reservedQuantity = Number((targetBalance.reservedQuantity + balance.reservedQuantity).toFixed(4));
        await targetBalance.save({ session });
        await InventoryBalance.deleteOne({ _id: balance._id }).session(session);
      } else {
        balance.productId = target._id;
        await balance.save({ session });
      }
      balancesMerged += 1;
    }

    // Repoint historical operational references so merged SKUs stay consolidated
    await Promise.all([
      PurchaseOrder.updateMany(
        { organizationId, 'lineItems.productId': source._id },
        { $set: { 'lineItems.$[elem].productId': target._id } },
        { arrayFilters: [{ 'elem.productId': source._id }], session },
      ),
      Invoice.updateMany(
        { organizationId, 'lineItems.productId': source._id },
        { $set: { 'lineItems.$[elem].productId': target._id } },
        { arrayFilters: [{ 'elem.productId': source._id }], session },
      ),
      Delivery.updateMany(
        { organizationId, 'deliveredItems.productId': source._id },
        { $set: { 'deliveredItems.$[elem].productId': target._id } },
        { arrayFilters: [{ 'elem.productId': source._id }], session },
      ),
      InventoryMovement.updateMany(
        { organizationId, productId: source._id },
        { $set: { productId: target._id } },
        { session },
      ),
      ProcurementRecommendation.updateMany(
        { organizationId, productId: source._id },
        { $set: { productId: target._id } },
        { session },
      ),
    ]);

    // Merge SalesHistory safely respecting the unique (org, warehouse, product, date, sourceReference) index
    const sourceSales = await SalesHistory.find({
      organizationId,
      productId: source._id,
    }).session(session);
    for (const sale of sourceSales) {
      const targetSale = await SalesHistory.findOne({
        organizationId,
        warehouseId: sale.warehouseId,
        productId: target._id,
        date: sale.date,
        sourceReference: sale.sourceReference,
      }).session(session);
      if (targetSale) {
        targetSale.quantitySold += sale.quantitySold;
        await targetSale.save({ session });
        await SalesHistory.deleteOne({ _id: sale._id }).session(session);
      } else {
        sale.productId = target._id;
        await sale.save({ session });
      }
    }

    // Repoint ProductMatchCandidate & ProductMatchFeedback so merged SKUs never
    // leave orphaned match queue entries or auto-link archived products via feedback.
    const sourceCandidates = await ProductMatchCandidate.find({
      organizationId,
      candidateProductId: source._id,
    }).session(session);
    for (const cand of sourceCandidates) {
      if (cand.decisionStatus === 'pending') {
        const dupTarget = await ProductMatchCandidate.findOne({
          organizationId,
          normalizedDescription: cand.normalizedDescription,
          candidateProductId: target._id,
          decisionStatus: 'pending',
        }).session(session);
        if (dupTarget) {
          await ProductMatchCandidate.deleteOne({ _id: cand._id }).session(session);
          continue;
        }
      }
      cand.candidateProductId = target._id;
      await cand.save({ session });
    }
    await ProductMatchCandidate.updateMany(
      { organizationId, correctedProductId: source._id },
      { $set: { correctedProductId: target._id } },
      { session },
    );

    const sourceFeedback = await ProductMatchFeedback.find({
      organizationId,
      productId: source._id,
    }).session(session);
    for (const fb of sourceFeedback) {
      const targetFb = await ProductMatchFeedback.findOne({
        organizationId,
        normalizedDescription: fb.normalizedDescription,
        productId: target._id,
      }).session(session);
      if (targetFb) {
        if (fb.reviewedAt && (!targetFb.reviewedAt || fb.reviewedAt > targetFb.reviewedAt)) {
          targetFb.label = fb.label;
          targetFb.sourceDecision = fb.sourceDecision;
          targetFb.reviewedAt = fb.reviewedAt;
          targetFb.reviewedByUserId = fb.reviewedByUserId;
          await targetFb.save({ session });
        }
        await ProductMatchFeedback.deleteOne({ _id: fb._id }).session(session);
      } else {
        fb.productId = target._id;
        fb.sku = target.sku;
        await fb.save({ session });
      }
    }

    source.status = 'archived';
    source.mergedIntoProductId = target._id;
    await source.save({ session });

    await recordAuditLog(
      {
        organizationId,
        userId,
        entityType: 'product',
        entityId: String(target._id),
        action: 'products_merged',
        beforeState: { sourceProductId, sourceSku: source.sku, targetSku: target.sku },
        afterState: { mergedInto: String(target._id), reason, offersMoved, balancesMerged },
        correlationId,
      },
      session,
    );

    return {
      sourceSku: source.sku,
      targetSku: target.sku,
      targetProductId: String(target._id),
      offersMoved,
      balancesMerged,
    };
  });
}

export async function ensureSupplierBelongsToOrg(organizationId, supplierId) {
  const supplier = await Supplier.findOne({ _id: supplierId, organizationId }).lean();
  if (!supplier) throw notFound('Supplier not found in organization');
  return supplier;
}
