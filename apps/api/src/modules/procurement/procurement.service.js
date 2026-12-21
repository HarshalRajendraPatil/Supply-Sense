import {
  applyOrderQuantityConstraints,
  calculateInventoryPosition,
  calculateLineTotalMinor,
  calculateReorderPoint,
  calculateRuleBasedSafetyStock,
  addDaysUtc,
  normalizeDocumentIdentifier,
} from '@supplysense/utils';
import {
  InventoryBalance,
  Organization,
  ProcurementRecommendation,
  PurchaseOrder,
  SalesHistory,
  Supplier,
  SupplierMetric,
  SupplierProduct,
} from '../../database/models/index.js';
import { notFound } from '../../utils/AppError.js';
import { getIncomingStockMap } from '../inventory/inventory.service.js';

/**
 * Computes minor-unit subtotal, tax, and total from validated line items.
 */
export function computeLineItemsTotals(lineItems) {
  let subtotalMinor = 0;
  let taxMinor = 0;
  let totalAmountMinor = 0;

  const computed = lineItems.map((item) => {
    const calc = calculateLineTotalMinor({
      quantity: item.quantity,
      unitPriceMinor: item.unitPriceMinor,
      discountPercent: item.discountPercent || 0,
      taxPercent: item.taxPercent || 0,
    });
    subtotalMinor += calc.taxableMinor;
    taxMinor += calc.taxMinor;
    totalAmountMinor += calc.lineTotalMinor;
    return {
      ...item,
      receivedQuantity: item.receivedQuantity ?? 0,
      lineTotalMinor: calc.lineTotalMinor,
    };
  });

  return { lineItems: computed, subtotalMinor, taxMinor, totalAmountMinor };
}

/**
 * Generates deterministic, clearly labeled rule-based procurement recommendations
 * using current inventory position, historical sales velocity, supplier offers, MOQ,
 * and historical late-delivery rates. (OR-Tools + ML forecasts will plug in later.)
 */
export async function generateRuleBasedRecommendations({
  organizationId,
  warehouseId = null,
  lookbackDays = 30,
  horizonDays = 14,
}) {
  const org = await Organization.findById(organizationId).lean();
  const balanceFilter = { organizationId };
  if (warehouseId) balanceFilter.warehouseId = warehouseId;

  const sinceDate = addDaysUtc(new Date(), -lookbackDays);

  const [balances, incomingMap, salesAgg, offers, metrics] = await Promise.all([
    InventoryBalance.find(balanceFilter)
      .populate('productId', 'sku canonicalName baseUnit standardCostMinor currency defaultReorderPoint defaultSafetyStock status')
      .populate('warehouseId', 'name code')
      .lean(),
    getIncomingStockMap(organizationId),
    SalesHistory.aggregate([
      {
        $match: {
          organizationId: org._id,
          date: { $gte: sinceDate },
          availabilityStatus: { $ne: 'stockout' },
        },
      },
      {
        $group: {
          _id: { warehouseId: '$warehouseId', productId: '$productId' },
          totalSold: { $sum: '$quantitySold' },
          daysObserved: { $sum: 1 },
        },
      },
    ]),
    SupplierProduct.find({ organizationId })
      .populate('supplierId', 'name code status quotedLeadTimeDays defaultCurrency')
      .lean(),
    SupplierMetric.find({ organizationId, period: 'all_time' }).lean(),
  ]);

  const salesMap = new Map(
    salesAgg.map((row) => [`${row._id.warehouseId}:${row._id.productId}`, row]),
  );
  const metricMap = new Map(metrics.map((m) => [String(m.supplierId), m]));
  const offersByProduct = new Map();
  for (const offer of offers) {
    if (!offer.supplierId || offer.supplierId.status === 'archived') continue;
    const key = String(offer.productId);
    if (!offersByProduct.has(key)) offersByProduct.set(key, []);
    offersByProduct.get(key).push(offer);
  }

  const created = [];
  for (const balance of balances) {
    const product = balance.productId;
    const warehouse = balance.warehouseId;
    if (!product || product.status !== 'active' || !warehouse) continue;

    const prodId = String(product._id);
    const whId = String(warehouse._id);
    const productOffers = offersByProduct.get(prodId) || [];
    if (productOffers.length === 0) continue;

    // Pick preferred supplier first, then matching org currency (avoid comparing raw minor units across currencies), then risk-adjusted price
    const orgCurrency = org?.defaultCurrency || 'INR';
    const rankedOffers = [...productOffers].sort((a, b) => {
      if (a.isPreferred && !b.isPreferred) return -1;
      if (!a.isPreferred && b.isPreferred) return 1;
      const aMatches = (a.currency || orgCurrency) === orgCurrency;
      const bMatches = (b.currency || orgCurrency) === orgCurrency;
      if (aMatches && !bMatches) return -1;
      if (!aMatches && bMatches) return 1;
      if ((a.currency || orgCurrency) !== (b.currency || orgCurrency)) {
        const aMetric = metricMap.get(String(a.supplierId._id));
        const bMetric = metricMap.get(String(b.supplierId._id));
        return (aMetric?.lateDeliveryRate || 0) - (bMetric?.lateDeliveryRate || 0);
      }
      const aMetric = metricMap.get(String(a.supplierId._id));
      const bMetric = metricMap.get(String(b.supplierId._id));
      const aPenalty = 1 + (aMetric?.lateDeliveryRate || 0) * 0.25;
      const bPenalty = 1 + (bMetric?.lateDeliveryRate || 0) * 0.25;
      return a.normalizedUnitPriceMinor * aPenalty - b.normalizedUnitPriceMinor * bPenalty;
    });

    const chosenOffer = rankedOffers[0];
    const supplier = chosenOffer.supplierId;
    const supplierMetric = metricMap.get(String(supplier._id));
    const lateRate = supplierMetric?.lateDeliveryRate ?? 0;
    const leadTimeDays = chosenOffer.leadTimeDays ?? supplier.quotedLeadTimeDays ?? 7;

    const incomingQuantity = incomingMap.get(`${whId}:${prodId}`) || 0;
    const inventoryPosition = calculateInventoryPosition({
      onHandQuantity: balance.onHandQuantity,
      incomingQuantity,
      reservedQuantity: balance.reservedQuantity,
    });

    const salesStats = salesMap.get(`${whId}:${prodId}`);
    const avgDailyDemand = salesStats ? salesStats.totalSold / Math.max(1, lookbackDays) : 0;
    const safetyStock =
      balance.safetyStock !== null && balance.safetyStock !== undefined
        ? balance.safetyStock
        : product.defaultSafetyStock > 0
          ? product.defaultSafetyStock
          : calculateRuleBasedSafetyStock({
              averageDailyDemand: avgDailyDemand,
              leadTimeDays,
              lateDeliveryRate: lateRate,
            });

    const reorderPoint =
      balance.reorderPoint !== null && balance.reorderPoint !== undefined
        ? balance.reorderPoint
        : product.defaultReorderPoint > 0
          ? product.defaultReorderPoint
          : calculateReorderPoint({
              averageDailyDemand: avgDailyDemand,
              leadTimeDays,
              safetyStock,
            });

    const targetStock = Math.ceil(avgDailyDemand * horizonDays + safetyStock);
    const needed = Math.max(reorderPoint, targetStock) - inventoryPosition;

    if (inventoryPosition > reorderPoint && needed <= 0) {
      continue;
    }
    if (needed <= 0) continue;

    // Avoid spamming duplicate active draft/modified recommendations for the same SKU+warehouse
    const existingDraft = await ProcurementRecommendation.findOne({
      organizationId,
      productId: product._id,
      warehouseId: warehouse._id,
      status: { $in: ['draft', 'modified'] },
    }).lean();
    if (existingDraft) continue;

    const recommendedQuantity = applyOrderQuantityConstraints(
      needed,
      chosenOffer.moq || 1,
      chosenOffer.packQuantity || 1,
    );
    const estimatedCostMinor = Math.round(
      recommendedQuantity * chosenOffer.normalizedUnitPriceMinor,
    );
    const recommendedOrderDate = new Date();
    const expectedDeliveryDate = addDaysUtc(recommendedOrderDate, leadTimeDays);

    const riskText =
      supplierMetric && supplierMetric.deliveredOrders >= 3
        ? `${Math.round(lateRate * 100)}% historical late-delivery rate (${supplierMetric.deliveredOrders} deliveries)`
        : 'insufficient delivery history';

    const rationale = [
      `Rule-based MERN recommendation (non-ML).`,
      `Inventory position is ${inventoryPosition} (on-hand ${balance.onHandQuantity} + incoming ${incomingQuantity} - reserved ${balance.reservedQuantity}) vs reorder point ${reorderPoint}.`,
      avgDailyDemand > 0
        ? `Average daily demand over ${lookbackDays}d is ${avgDailyDemand.toFixed(2)} units.`
        : `No non-stockout sales observed over the past ${lookbackDays}d; using configured reorder thresholds.`,
      `Selected ${supplier.name} (MOQ ${chosenOffer.moq || 1}, lead time ${leadTimeDays}d, ${riskText}).`,
    ].join(' ');

    const rec = await ProcurementRecommendation.create({
      organizationId,
      productId: product._id,
      warehouseId: warehouse._id,
      supplierId: supplier._id,
      recommendedQuantity,
      estimatedCostMinor,
      currency: chosenOffer.currency || org?.defaultCurrency || 'INR',
      recommendedOrderDate,
      expectedDeliveryDate,
      source: 'rule_based_mern',
      supportingSnapshot: {
        onHandQuantity: balance.onHandQuantity,
        incomingQuantity,
        reservedQuantity: balance.reservedQuantity,
        inventoryPosition,
        reorderPoint,
        safetyStock,
        averageDailyDemand: Number(avgDailyDemand.toFixed(3)),
        lookbackDays,
        horizonDays,
        supplierLateDeliveryRate: supplierMetric?.lateDeliveryRate ?? null,
        supplierDeliveredOrders: supplierMetric?.deliveredOrders ?? 0,
      },
      constraintSummary: {
        moqApplied: chosenOffer.moq || 1,
        packQuantityApplied: chosenOffer.packQuantity || 1,
        leadTimeDays,
        maxSupplyCapacity: chosenOffer.maxSupplyCapacity ?? null,
        solver: 'deterministic_rule_based',
      },
      rationale,
      status: 'draft',
    });

    created.push(rec.toObject());
  }

  return created;
}

export async function createDraftPoFromRecommendation(
  { organizationId, recommendation, supplier, userId },
  session,
) {
  const offer = await SupplierProduct.findOne({
    organizationId,
    supplierId: supplier._id,
    productId: recommendation.productId,
  })
    .session(session)
    .lean();

  const unitPriceMinor =
    offer?.normalizedUnitPriceMinor ??
    Math.round(recommendation.estimatedCostMinor / Math.max(1, recommendation.recommendedQuantity));

  const suffix = Math.random().toString(16).slice(2, 6).toUpperCase();
  const orderNumber = `PO-REC-${Date.now().toString(36).toUpperCase()}-${suffix}`;
  const totals = computeLineItemsTotals([
    {
      productId: recommendation.productId,
      description: `Replenishment order from recommendation ${String(recommendation._id).slice(-6)}`,
      quantity: recommendation.recommendedQuantity,
      unit: offer?.quotedUnit || 'unit',
      unitPriceMinor,
      discountPercent: 0,
      taxPercent: 0,
    },
  ]);

  const [po] = await PurchaseOrder.create(
    [
      {
        organizationId,
        supplierId: supplier._id,
        warehouseId: recommendation.warehouseId,
        orderNumber,
        normalizedOrderNumber: normalizeDocumentIdentifier(orderNumber),
        orderDate: new Date(),
        promisedDeliveryDate: recommendation.expectedDeliveryDate || addDaysUtc(new Date(), 7),
        status: 'draft',
        currency: recommendation.currency,
        lineItems: totals.lineItems,
        subtotalMinor: totals.subtotalMinor,
        taxMinor: totals.taxMinor,
        totalAmountMinor: totals.totalAmountMinor,
        notes: `Created from approved recommendation ${recommendation._id}`,
        sourceRecommendationId: recommendation._id,
        createdByUserId: userId,
      },
    ],
    { session },
  );

  return po;
}

export async function ensureSupplierExists(organizationId, supplierId, session = null) {
  const query = Supplier.findOne({ _id: supplierId, organizationId });
  if (session) query.session(session);
  const s = await query.lean();
  if (!s) throw notFound('Supplier not found in organization');
  return s;
}
