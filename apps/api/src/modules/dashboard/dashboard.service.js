import mongoose from 'mongoose';
import { addDaysUtc } from '@supplysense/utils';
import {
  AuditLog,
  InventoryBalance,
  Organization,
  PriceAnomaly,
  ProcessingJob,
  ProcurementRecommendation,
  Product,
  PurchaseOrder,
  SalesHistory,
  Supplier,
  SupplierMetric,
} from '../../database/models/index.js';
import { enrichBalances, getIncomingStockMap } from '../inventory/inventory.service.js';

export async function buildDashboardSummary(organizationId) {
  const orgId = new mongoose.Types.ObjectId(organizationId);
  const sixMonthsAgo = addDaysUtc(new Date(), -180);

  const [
    org,
    totalProducts,
    totalSuppliers,
    pendingRecommendations,
    activeAnomalies,
    failedJobsCount,
    balances,
    incomingMap,
    supplierMetrics,
    spendByMonth,
    salesByWeek,
    recentActivity,
  ] = await Promise.all([
    Organization.findById(orgId).select('name defaultCurrency isDemoSynthetic settings').lean(),
    Product.countDocuments({ organizationId: orgId, status: 'active' }),
    Supplier.countDocuments({ organizationId: orgId, status: { $ne: 'archived' } }),
    ProcurementRecommendation.countDocuments({
      organizationId: orgId,
      status: { $in: ['draft', 'modified'] },
    }),
    PriceAnomaly.countDocuments({
      organizationId: orgId,
      reviewStatus: { $in: ['pending_review', 'requires_investigation'] },
    }),
    ProcessingJob.countDocuments({ organizationId: orgId, status: 'failed' }),
    InventoryBalance.find({ organizationId: orgId })
      .populate('productId', 'sku canonicalName category standardCostMinor defaultReorderPoint defaultSafetyStock defaultMaxStock status')
      .populate('warehouseId', 'name code')
      .lean(),
    getIncomingStockMap(organizationId),
    SupplierMetric.find({ organizationId: orgId, period: 'all_time' })
      .populate('supplierId', 'name code')
      .sort({ deliveredOrders: -1 })
      .limit(8)
      .lean(),
    PurchaseOrder.aggregate([
      { $match: { organizationId: orgId, status: { $ne: 'cancelled' }, orderDate: { $gte: sixMonthsAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$orderDate' } },
          totalMinor: { $sum: '$totalAmountMinor' },
          orderCount: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    SalesHistory.aggregate([
      { $match: { organizationId: orgId, date: { $gte: addDaysUtc(new Date(), -84) } } },
      { $group: { _id: { $dateToString: { format: '%Y-W%V', date: '$date' } }, quantitySold: { $sum: '$quantitySold' } } },
      { $sort: { _id: 1 } },
    ]),
    AuditLog.find({ organizationId: orgId })
      .populate('userId', 'name email')
      .sort({ createdAt: -1 })
      .limit(10)
      .lean(),
  ]);

  const enriched = enrichBalances(
    balances.filter((b) => b.productId && b.productId.status !== 'archived'),
    incomingMap,
  );
  const lowStockItems = enriched.filter((i) => ['out_of_stock', 'critical', 'low'].includes(i.stockStatus));

  const categoryTotals = new Map();
  for (const item of enriched) {
    const cat = item.product?.category || 'General';
    categoryTotals.set(cat, (categoryTotals.get(cat) || 0) + item.onHandQuantity);
  }

  return {
    currency: org?.defaultCurrency || 'INR',
    isDemoSynthetic: Boolean(org?.isDemoSynthetic),
    summary: {
      totalProducts,
      totalSuppliers,
      totalInventoryValueMinor: enriched.reduce((sum, item) => sum + (item.estimatedValueMinor || 0), 0),
      lowStockCount: lowStockItems.length,
      pendingRecommendations,
      activeAnomalies,
      failedJobsCount,
    },
    charts: {
      inventoryDistribution: [...categoryTotals.entries()]
        .map(([category, quantity]) => ({ category, quantity }))
        .sort((a, b) => b.quantity - a.quantity)
        .slice(0, 6),
      supplierDeliveryPerformance: supplierMetrics
        .filter((m) => m.supplierId)
        .map((m) => ({
          supplierId: String(m.supplierId._id),
          name: m.supplierId.name,
          code: m.supplierId.code,
          onTimeOrders: Math.max(0, m.deliveredOrders - m.lateOrders),
          lateOrders: m.lateOrders,
          onTimePercent: m.onTimeRate !== null ? Math.round(m.onTimeRate * 100) : null,
        })),
      purchasingExpenditure: spendByMonth.map((m) => ({
        month: m._id,
        totalMinor: m.totalMinor,
        orderCount: m.orderCount,
      })),
      historicalDemand: salesByWeek.map((w) => ({
        week: w._id,
        actualQuantity: w.quantitySold,
        forecastQuantity: null,
      })),
    },
    alerts: {
      lowStock: lowStockItems.slice(0, 6).map((i) => ({
        sku: i.product?.sku,
        name: i.product?.canonicalName,
        warehouse: i.warehouse?.name,
        inventoryPosition: i.inventoryPosition,
        reorderPoint: i.reorderPoint,
        stockStatus: i.stockStatus,
      })),
      highRiskSuppliers: supplierMetrics
        .filter((m) => {
          const mediumMax = org?.settings?.riskThresholds?.mediumMax ?? 0.5;
          return m.supplierId && m.deliveredOrders >= 3 && (m.lateDeliveryRate || 0) > mediumMax;
        })
        .map((m) => ({
          supplierId: String(m.supplierId._id),
          name: m.supplierId.name,
          latePercent: Math.round((m.lateDeliveryRate || 0) * 100),
        })),
      failedJobsCount,
      activeAnomalies,
    },
    recentActivity: recentActivity.map((log) => ({
      id: String(log._id),
      entityType: log.entityType,
      action: log.action,
      afterState: log.afterState,
      user: log.userId ? log.userId.name : 'System',
      createdAt: log.createdAt,
    })),
  };
}
