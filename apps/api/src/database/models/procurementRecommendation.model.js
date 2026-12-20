import mongoose from 'mongoose';
import { CURRENCIES, RECOMMENDATION_STATUSES } from '@supplysense/contracts';

const procurementRecommendationSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    recommendedQuantity: { type: Number, required: true, min: 1 },
    estimatedCostMinor: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: CURRENCIES, default: 'INR' },
    recommendedOrderDate: { type: Date, required: true },
    expectedDeliveryDate: { type: Date, default: null },
    source: {
      type: String,
      enum: ['rule_based_mern', 'ortools_ml', 'manual'],
      default: 'rule_based_mern',
    },
    supportingForecastId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DemandForecast',
      default: null,
    },
    supportingRiskPredictionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SupplierRiskPrediction',
      default: null,
    },
    supportingAnomalyIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'PriceAnomaly' }],
    supportingSnapshot: { type: mongoose.Schema.Types.Mixed, default: {} },
    constraintSummary: { type: mongoose.Schema.Types.Mixed, default: {} },
    rationale: { type: String, default: '', maxlength: 1200 },
    status: { type: String, enum: RECOMMENDATION_STATUSES, default: 'draft' },
    explanationReference: { type: String, default: null },
    createdPurchaseOrderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PurchaseOrder',
      default: null,
    },
  },
  { timestamps: true, collection: 'procurementRecommendations' },
);

procurementRecommendationSchema.index({ organizationId: 1, status: 1, createdAt: -1 });
procurementRecommendationSchema.index({ organizationId: 1, productId: 1, warehouseId: 1 });

export const ProcurementRecommendation = mongoose.model(
  'ProcurementRecommendation',
  procurementRecommendationSchema,
);
