import mongoose from 'mongoose';

const workflowRunSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    workflowType: { type: String, required: true },
    inputCutoffAt: { type: Date, default: () => new Date() },
    status: {
      type: String,
      enum: ['queued', 'running', 'awaiting_review', 'completed', 'failed', 'partially_completed'],
      default: 'queued',
    },
    resultReferences: { type: mongoose.Schema.Types.Mixed, default: {} },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'workflowRuns' },
);

export const WorkflowRun = mongoose.model('WorkflowRun', workflowRunSchema);
