import mongoose from 'mongoose';
import { RISK_CATEGORIES } from '@supplysense/contracts';

const supplierRiskPredictionSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    purchaseOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseOrder', default: null },
    lateDeliveryProbability: { type: Number, default: null, min: 0, max: 1 },
    riskCategory: { type: String, enum: RISK_CATEGORIES, default: 'insufficient_data' },
    modelVersionId: { type: mongoose.Schema.Types.ObjectId, ref: 'ModelVersion', default: null },
    inputCutoffAt: { type: Date, default: () => new Date() },
    generatedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true, collection: 'supplierRiskPredictions' },
);

supplierRiskPredictionSchema.index({ organizationId: 1, supplierId: 1, generatedAt: -1 });

export const SupplierRiskPrediction = mongoose.model(
  'SupplierRiskPrediction',
  supplierRiskPredictionSchema,
);
