import mongoose from 'mongoose';

const productMatchFeedbackSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    sourceDescription: { type: String, required: true, trim: true, maxlength: 400 },
    normalizedDescription: { type: String, required: true, trim: true, lowercase: true, maxlength: 400 },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    sku: { type: String, default: '', trim: true, maxlength: 80 },
    /** 1 = positive match confirmed/corrected/approved by human; 0 = explicit negative */
    label: { type: Number, enum: [0, 1], required: true },
    sourceDecision: {
      type: String,
      enum: ['confirmed', 'corrected', 'rejected', 'rejected_by_correction', 'document_approved'],
      required: true,
    },
    /** Engineered 10-feature vector snapshot captured at review time for supervised reranker training */
    features: {
      semanticSimilarity: { type: Number, default: 0 },
      tokenSimilarity: { type: Number, default: 0 },
      attributeScore: { type: Number, default: 0 },
      skuMatch: { type: Number, default: 0 },
      modelMatch: { type: Number, default: 0 },
      modelConflict: { type: Number, default: 0 },
      brandMatch: { type: Number, default: 0 },
      unitMatch: { type: Number, default: 0 },
      unitConflict: { type: Number, default: 0 },
      numericSpecConflictCount: { type: Number, default: 0 },
    },
    reviewedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, collection: 'productMatchFeedback' },
);

productMatchFeedbackSchema.index(
  { organizationId: 1, normalizedDescription: 1, productId: 1 },
  { unique: true },
);
productMatchFeedbackSchema.index({ organizationId: 1, label: 1, reviewedAt: -1 });

export const ProductMatchFeedback = mongoose.model(
  'ProductMatchFeedback',
  productMatchFeedbackSchema,
);
