import {
  InventoryBalance,
  Product,
  ProductMatchCandidate,
  Supplier,
  SupplierProduct,
} from '../../database/models/index.js';
import { withTransaction } from '../../database/connection.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { recordAuditLog } from '../../services/audit.service.js';

function tokenize(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2),
  );
}

function jaccardSimilarity(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : Number((intersection / union).toFixed(4));
}

/**
 * Deterministic token + structured-attribute product matcher used during the MERN phase.
 * Semantic embeddings from Python sentence-transformers will plug in here later.
 */
export async function findAndStoreMatchCandidates({
  organizationId,
  description,
  brand = '',
  modelNumber = '',
  baseUnit = '',
  limit = 5,
}) {
  const products = await Product.find({ organizationId, status: 'active' })
    .select('sku canonicalName brand modelNumber baseUnit specifications category')
    .lean();

  const queryTokens = tokenize(`${description} ${brand} ${modelNumber}`);
  const normBrand = brand.trim().toLowerCase();
  const normModel = modelNumber.trim().toLowerCase();

  const scored = products
    .map((p) => {
      const targetTokens = tokenize(`${p.canonicalName} ${p.sku} ${p.brand} ${p.modelNumber}`);
      const tokenSimilarity = jaccardSimilarity(queryTokens, targetTokens);
      const modelMatch =
        normModel && p.modelNumber && p.modelNumber.toLowerCase() === normModel;
      const modelConflict =
        normModel && p.modelNumber && p.modelNumber.toLowerCase() !== normModel;
      const brandMatch = normBrand && p.brand && p.brand.toLowerCase() === normBrand;
      const unitMatch = baseUnit && p.baseUnit === baseUnit;
      const unitConflict = baseUnit && p.baseUnit !== baseUnit;

      let attributeMatchStatus = 'unknown';
      if (modelConflict || unitConflict) {
        attributeMatchStatus = 'conflict';
      } else if (modelMatch && (brandMatch || !normBrand)) {
        attributeMatchStatus = 'matched';
      } else if (brandMatch || unitMatch) {
        attributeMatchStatus = 'partial';
      }

      const compositeScore = Number(
        Math.min(
          1,
          tokenSimilarity * 0.65 +
            (modelMatch ? 0.25 : 0) +
            (brandMatch ? 0.1 : 0) -
            (modelConflict ? 0.3 : 0),
        ).toFixed(4),
      );

      let matchClassification = 'no_match';
      if (attributeMatchStatus === 'conflict') {
        matchClassification = 'uncertain';
      } else if (compositeScore >= 0.72) {
        matchClassification = 'high_confidence';
      } else if (compositeScore >= 0.4) {
        matchClassification = 'possible_match';
      } else if (compositeScore >= 0.2) {
        matchClassification = 'uncertain';
      }

      return {
        product: p,
        tokenSimilarity,
        compositeScore,
        attributeMatchStatus,
        attributeEvidence: {
          brandMatch: Boolean(brandMatch),
          modelMatch: Boolean(modelMatch),
          modelConflict: Boolean(modelConflict),
          unitMatch: Boolean(unitMatch),
          unitConflict: Boolean(unitConflict),
        },
        matchClassification,
      };
    })
    .filter((entry) => entry.tokenSimilarity > 0 || entry.attributeMatchStatus === 'matched')
    .sort((a, b) => b.compositeScore - a.compositeScore)
    .slice(0, limit);

  const created = [];
  for (const entry of scored) {
    const candidate = await ProductMatchCandidate.create({
      organizationId,
      sourceDescription: description,
      candidateProductId: entry.product._id,
      semanticSimilarity: null,
      tokenSimilarity: entry.tokenSimilarity,
      attributeMatchStatus: entry.attributeMatchStatus,
      attributeEvidence: entry.attributeEvidence,
      matchClassification: entry.matchClassification,
      decisionStatus: 'pending',
    });
    created.push({
      id: String(candidate._id),
      sourceDescription: candidate.sourceDescription,
      semanticSimilarity: null,
      tokenSimilarity: entry.tokenSimilarity,
      compositeScore: entry.compositeScore,
      attributeMatchStatus: entry.attributeMatchStatus,
      attributeEvidence: entry.attributeEvidence,
      matchClassification: entry.matchClassification,
      decisionStatus: candidate.decisionStatus,
      candidateProduct: { ...entry.product, id: String(entry.product._id) },
    });
  }

  return created;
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
        targetBalance.onHandQuantity += balance.onHandQuantity;
        targetBalance.reservedQuantity += balance.reservedQuantity;
        await targetBalance.save({ session });
        await InventoryBalance.deleteOne({ _id: balance._id }).session(session);
      } else {
        balance.productId = target._id;
        await balance.save({ session });
      }
      balancesMerged += 1;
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
