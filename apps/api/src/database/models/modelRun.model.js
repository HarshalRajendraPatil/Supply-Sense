import mongoose from 'mongoose';

const modelRunSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      default: null,
      index: true,
    },
    modelVersionId: { type: mongoose.Schema.Types.ObjectId, ref: 'ModelVersion', required: true },
    runType: { type: String, enum: ['training', 'inference', 'evaluation'], required: true },
    inputCutoffAt: { type: Date, default: () => new Date() },
    parameters: { type: mongoose.Schema.Types.Mixed, default: {} },
    metrics: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ['queued', 'running', 'completed', 'failed'], default: 'queued' },
    durationMs: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'modelRuns' },
);

export const ModelRun = mongoose.model('ModelRun', modelRunSchema);
