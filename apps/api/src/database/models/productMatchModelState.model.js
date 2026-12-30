import mongoose from 'mongoose';

const productMatchModelStateSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      unique: true,
    },
    version: { type: Number, default: 1, min: 1 },
    modelType: { type: String, default: 'logistic_reranker_v1' },
    featureNames: { type: [String], default: [] },
    coef: { type: [Number], default: [] },
    intercept: { type: Number, default: 0 },
    scalerMean: { type: [Number], default: [] },
    scalerScale: { type: [Number], default: [] },
    feedbackCount: { type: Number, default: 0 },
    positiveCount: { type: Number, default: 0 },
    negativeCount: { type: Number, default: 0 },
    baselineRowsUsed: { type: Number, default: 0 },
    metrics: { type: mongoose.Schema.Types.Mixed, default: {} },
    trainedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    trainedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, collection: 'productMatchModelStates' },
);

export const ProductMatchModelState = mongoose.model(
  'ProductMatchModelState',
  productMatchModelStateSchema,
);
