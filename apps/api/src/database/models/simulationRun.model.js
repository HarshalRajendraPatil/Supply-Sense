import mongoose from 'mongoose';

const simulationRunSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    policyName: { type: String, required: true, maxlength: 120 },
    dataScope: { type: String, default: 'organization' },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    randomSeed: { type: Number, default: 42 },
    parameters: { type: mongoose.Schema.Types.Mixed, default: {} },
    results: { type: mongoose.Schema.Types.Mixed, default: null },
    isSimulated: { type: Boolean, default: true },
    status: {
      type: String,
      enum: ['queued', 'running', 'completed', 'failed'],
      default: 'queued',
    },
  },
  { timestamps: true, collection: 'simulationRuns' },
);

export const SimulationRun = mongoose.model('SimulationRun', simulationRunSchema);
