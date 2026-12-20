import mongoose from 'mongoose';

const workflowStepSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    workflowRunId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkflowRun', required: true },
    stage: { type: String, required: true },
    status: {
      type: String,
      enum: ['queued', 'running', 'completed', 'failed', 'skipped'],
      default: 'queued',
    },
    inputReference: { type: String, default: '' },
    outputReference: { type: String, default: '' },
    attemptCount: { type: Number, default: 0 },
    errorCode: { type: String, default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'workflowSteps' },
);

workflowStepSchema.index({ organizationId: 1, workflowRunId: 1 });

export const WorkflowStep = mongoose.model('WorkflowStep', workflowStepSchema);
