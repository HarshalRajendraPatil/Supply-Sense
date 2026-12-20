import mongoose from 'mongoose';

const modelPerformanceSnapshotSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      default: null,
      index: true,
    },
    modelVersionId: { type: mongoose.Schema.Types.ObjectId, ref: 'ModelVersion', required: true },
    metricName: { type: String, required: true },
    metricValue: { type: Number, required: true },
    scope: { type: String, default: 'global' },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
  },
  { timestamps: true, collection: 'modelPerformanceSnapshots' },
);

export const ModelPerformanceSnapshot = mongoose.model(
  'ModelPerformanceSnapshot',
  modelPerformanceSnapshotSchema,
);
