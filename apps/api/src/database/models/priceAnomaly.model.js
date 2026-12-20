import mongoose from 'mongoose';
import { ANOMALY_REVIEW_STATUSES, CURRENCIES } from '@supplysense/contracts';

const priceAnomalySchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    transactionId: { type: String, required: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    observedPriceMinor: { type: Number, required: true, min: 0 },
    referencePriceMinMinor: { type: Number, default: null },
    referencePriceMaxMinor: { type: Number, default: null },
    currency: { type: String, enum: CURRENCIES, default: 'INR' },
    anomalyScore: { type: Number, required: true },
    explanation: { type: String, default: '' },
    reviewStatus: {
      type: String,
      enum: ANOMALY_REVIEW_STATUSES,
      default: 'pending_review',
    },
    reviewNotes: { type: String, default: '', maxlength: 1000 },
    dismissReason: { type: String, default: '', maxlength: 400 },
    reviewedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    modelVersionId: { type: mongoose.Schema.Types.ObjectId, ref: 'ModelVersion', default: null },
  },
  { timestamps: true, collection: 'priceAnomalies' },
);

priceAnomalySchema.index({ organizationId: 1, reviewStatus: 1, createdAt: -1 });

export const PriceAnomaly = mongoose.model('PriceAnomaly', priceAnomalySchema);
