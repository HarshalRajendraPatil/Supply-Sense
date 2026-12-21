import {
  Delivery,
  PurchaseOrder,
  SupplierMetric,
  SupplierRiskPrediction,
} from '../../database/models/index.js';
import { daysBetweenUtc } from '@supplysense/utils';

const MIN_DELIVERIES_FOR_RISK = 3;

/**
 * Recomputes all-time delivery metrics for a supplier inside an organization.
 * Optionally participates in a Mongoose transaction session.
 */
export async function recomputeSupplierMetrics(organizationId, supplierId, session = null) {
  const poQuery = PurchaseOrder.find({ organizationId, supplierId }).select('status orderDate');
  const delQuery = Delivery.find({ organizationId, supplierId });
  if (session) {
    poQuery.session(session);
    delQuery.session(session);
  }

  const [orders, deliveries] = await Promise.all([poQuery.lean(), delQuery.lean()]);

  const totalOrders = orders.length;
  const cancelledOrders = orders.filter((o) => o.status === 'cancelled').length;
  const activeDeliveries = deliveries.filter((d) => d.deliveryStatus !== 'cancelled');
  const uniqueDeliveredByPo = new Map();
  for (const d of activeDeliveries) {
    const key = String(d.purchaseOrderId);
    const existing = uniqueDeliveredByPo.get(key);
    if (!existing || new Date(d.actualDeliveryDate).getTime() >= new Date(existing.actualDeliveryDate).getTime()) {
      uniqueDeliveredByPo.set(key, d);
    }
  }
  const uniqueDeliveries = [...uniqueDeliveredByPo.values()];
  const deliveredOrders = uniqueDeliveries.length;
  const lateOrders = uniqueDeliveries.filter((d) => d.isLate).length;
  const qualityIssueCount = uniqueDeliveries.reduce(
    (sum, d) => sum + d.deliveredItems.filter((item) => item.qualityIssue).length,
    0,
  );

  const averageDelayDays =
    deliveredOrders > 0
      ? Number(
          (uniqueDeliveries.reduce((sum, d) => sum + (d.delayDays || 0), 0) / deliveredOrders).toFixed(2),
        )
      : 0;

  const poMap = new Map(orders.map((o) => [String(o._id), o]));
  let totalLeadTime = 0;
  let leadTimeSamples = 0;
  for (const d of uniqueDeliveries) {
    const po = poMap.get(String(d.purchaseOrderId));
    if (po?.orderDate) {
      totalLeadTime += Math.max(0, daysBetweenUtc(po.orderDate, d.actualDeliveryDate));
      leadTimeSamples += 1;
    }
  }
  const averageLeadTimeDays =
    leadTimeSamples > 0 ? Number((totalLeadTime / leadTimeSamples).toFixed(2)) : 0;

  const onTimeRate =
    deliveredOrders > 0
      ? Number(((deliveredOrders - lateOrders) / deliveredOrders).toFixed(4))
      : null;
  const lateDeliveryRate =
    deliveredOrders > 0 ? Number((lateOrders / deliveredOrders).toFixed(4)) : null;
  const activeOrders = totalOrders - cancelledOrders;
  const fulfillmentRate =
    activeOrders > 0
      ? Number((Math.min(deliveredOrders, activeOrders) / activeOrders).toFixed(4))
      : null;

  const opts = { upsert: true, new: true, setDefaultsOnInsert: true, ...(session ? { session } : {}) };

  const metric = await SupplierMetric.findOneAndUpdate(
    { organizationId, supplierId, period: 'all_time' },
    {
      $set: {
        totalOrders,
        deliveredOrders,
        lateOrders,
        cancelledOrders,
        qualityIssueCount,
        averageDelayDays,
        averageLeadTimeDays,
        onTimeRate,
        lateDeliveryRate,
        fulfillmentRate,
      },
    },
    opts,
  ).lean();

  return metric;
}

/**
 * Resolves supplier risk summary: uses persisted ML prediction when available,
 * otherwise computes a transparent historical late-rate indicator (or insufficient_data).
 */
export async function getSupplierRiskSummary(organizationId, supplierId, thresholds = { lowMax: 0.2, mediumMax: 0.5 }) {
  const [latestPrediction, metrics] = await Promise.all([
    SupplierRiskPrediction.findOne({ organizationId, supplierId })
      .sort({ generatedAt: -1 })
      .lean(),
    SupplierMetric.findOne({ organizationId, supplierId, period: 'all_time' }).lean(),
  ]);

  if (latestPrediction) {
    return {
      source: 'ml_prediction',
      riskCategory: latestPrediction.riskCategory,
      lateDeliveryProbability: latestPrediction.lateDeliveryProbability,
      generatedAt: latestPrediction.generatedAt,
      metrics,
    };
  }

  if (!metrics || metrics.deliveredOrders < MIN_DELIVERIES_FOR_RISK) {
    return {
      source: 'historical_rate_baseline',
      riskCategory: 'insufficient_data',
      lateDeliveryProbability: null,
      minimumDeliveriesRequired: MIN_DELIVERIES_FOR_RISK,
      note: 'Insufficient delivery history to produce a risk score.',
      metrics: metrics || { deliveredOrders: 0, lateOrders: 0, totalOrders: 0, onTimeRate: null, lateDeliveryRate: null },
    };
  }

  const rate = metrics.lateDeliveryRate ?? 0;
  let riskCategory = 'low';
  if (rate > thresholds.mediumMax) riskCategory = 'high';
  else if (rate >= thresholds.lowMax) riskCategory = 'medium';

  return {
    source: 'historical_rate_baseline',
    riskCategory,
    lateDeliveryProbability: rate,
    note: 'Derived from historical late-delivery rate baseline. XGBoost calibrated risk classifier will plug in during the Python AI phase.',
    metrics,
  };
}
