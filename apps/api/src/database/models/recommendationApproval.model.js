import mongoose from 'mongoose';
import { RECOMMENDATION_DECISIONS } from '@supplysense/contracts';

const recommendationApprovalSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    recommendationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProcurementRecommendation',
      required: true,
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    decision: { type: String, enum: RECOMMENDATION_DECISIONS, required: true },
    previousValues: { type: mongoose.Schema.Types.Mixed, default: null },
    newValues: { type: mongoose.Schema.Types.Mixed, default: null },
    comments: { type: String, default: '', maxlength: 1000 },
  },
  { timestamps: true, collection: 'recommendationApprovals' },
);

recommendationApprovalSchema.index({ organizationId: 1, recommendationId: 1, createdAt: -1 });

export const RecommendationApproval = mongoose.model(
  'RecommendationApproval',
  recommendationApprovalSchema,
);
