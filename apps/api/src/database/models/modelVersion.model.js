import mongoose from 'mongoose';

const modelVersionSchema = new mongoose.Schema(
  {
    modelName: { type: String, required: true, trim: true },
    version: { type: String, required: true, trim: true },
    task: { type: String, required: true },
    runtimeLibrary: { type: String, default: '' },
    featureSchemaVersion: { type: String, default: 'v1' },
    artifactUri: { type: String, default: '' },
    artifactChecksum: { type: String, default: '' },
    evaluationMetrics: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ['candidate', 'champion', 'retired', 'rolled_back'],
      default: 'candidate',
    },
  },
  { timestamps: true, collection: 'modelVersions' },
);

modelVersionSchema.index({ modelName: 1, version: 1 }, { unique: true });

export const ModelVersion = mongoose.model('ModelVersion', modelVersionSchema);
