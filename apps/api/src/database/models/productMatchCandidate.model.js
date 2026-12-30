import mongoose from 'mongoose';
import { MATCH_CLASSIFICATIONS, MATCH_DECISIONS } from '@supplysense/contracts';

const productMatchCandidateSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    sourceDescription: { type: String, required: true, trim: true, maxlength: 400 },
    normalizedDescription: { type: String, default: '', trim: true, lowercase: true, maxlength: 400 },
    sourceDocumentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Document', default: null },
    candidateProductId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    semanticSimilarity: { type: Number, default: null, min: 0, max: 1 },
    tokenSimilarity: { type: Number, default: 0, min: 0, max: 1 },
    attributeScore: { type: Number, default: 0, min: -1, max: 1 },
    compositeScore: { type: Number, default: 0, min: 0, max: 1 },
    modelProbability: { type: Number, default: null, min: 0, max: 1 },
    matchingEngine: { type: String, default: 'deterministic_token_and_attributes', maxlength: 80 },
    reasoning: { type: String, default: '', maxlength: 500 },
    attributeMatchStatus: {
      type: String,
      enum: ['matched', 'partial', 'conflict', 'unknown'],
      default: 'unknown',
    },
    attributeEvidence: { type: mongoose.Schema.Types.Mixed, default: {} },
    matchClassification: { type: String, enum: MATCH_CLASSIFICATIONS, default: 'uncertain' },
    decisionStatus: { type: String, enum: MATCH_DECISIONS, default: 'pending' },
    correctedProductId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    reviewedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    reviewReason: { type: String, default: '', maxlength: 500 },
  },
  { timestamps: true, collection: 'productMatchCandidates' },
);

productMatchCandidateSchema.index({ organizationId: 1, decisionStatus: 1, createdAt: -1 });
productMatchCandidateSchema.index({ organizationId: 1, normalizedDescription: 1, decisionStatus: 1 });

export const ProductMatchCandidate = mongoose.model(
  'ProductMatchCandidate',
  productMatchCandidateSchema,
);
