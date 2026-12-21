import {
  Delivery,
  InventoryBalance,
  InventoryMovement,
  Invoice,
  ProcurementRecommendation,
  Product,
  ProductMatchCandidate,
  PurchaseOrder,
  SalesHistory,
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
      const normUnit = baseUnit ? baseUnit.trim().toLowerCase() : '';
      const prodUnit = p.baseUnit ? p.baseUnit.trim().toLowerCase() : '';
      const unitMatch = normUnit && prodUnit === normUnit;
      const unitConflict = normUnit && prodUnit !== normUnit;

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
    const candidate = await ProductMatchCandidate.findOneAndUpdate(
      {
        organizationId,
        sourceDescription: description,
        candidateProductId: entry.product._id,
        decisionStatus: 'pending',
      },
      {
        $set: {
          semanticSimilarity: null,
          tokenSimilarity: entry.tokenSimilarity,
          attributeMatchStatus: entry.attributeMatchStatus,
          attributeEvidence: entry.attributeEvidence,
          matchClassification: entry.matchClassification,
        },
        $setOnInsert: {
          organizationId,
          sourceDescription: description,
          candidateProductId: entry.product._id,
          decisionStatus: 'pending',
        },
      },
      { upsert: true, new: true },
    ).lean();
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
