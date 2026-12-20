import mongoose from 'mongoose';

const supplierMetricSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    period: { type: String, default: 'all_time' },
    totalOrders: { type: Number, default: 0, min: 0 },
    deliveredOrders: { type: Number, default: 0, min: 0 },
    lateOrders: { type: Number, default: 0, min: 0 },
    cancelledOrders: { type: Number, default: 0, min: 0 },
    qualityIssueCount: { type: Number, default: 0, min: 0 },
    averageDelayDays: { type: Number, default: 0, min: 0 },
    averageLeadTimeDays: { type: Number, default: 0, min: 0 },
    onTimeRate: { type: Number, default: null },
    lateDeliveryRate: { type: Number, default: null },
    fulfillmentRate: { type: Number, default: null },
  },
  { timestamps: true, collection: 'supplierMetrics' },
);

supplierMetricSchema.index({ organizationId: 1, supplierId: 1, period: 1 }, { unique: true });

export const SupplierMetric = mongoose.model('SupplierMetric', supplierMetricSchema);
