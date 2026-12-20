import mongoose from 'mongoose';
import { JOB_STATUSES } from '@supplysense/contracts';

const processingJobSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    jobType: { type: String, required: true, maxlength: 80 },
    stage: { type: String, default: 'pending_worker_setup', maxlength: 80 },
    entityType: { type: String, default: '', maxlength: 60 },
    entityId: { type: mongoose.Schema.Types.ObjectId, default: null },
    bullmqQueue: { type: String, default: null },
    bullmqJobId: { type: String, default: null },
    workflowRunId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkflowRun', default: null },
    status: { type: String, enum: JOB_STATUSES, default: 'queued' },
    attemptCount: { type: Number, default: 0, min: 0 },
    idempotencyKey: { type: String, required: true },
    correlationId: { type: String, default: '' },
    progress: { type: Number, default: 0, min: 0, max: 100 },
    errorCode: { type: String, default: null },
    safeMessage: { type: String, default: '' },
    requestedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'processingJobs' },
);

processingJobSchema.index({ organizationId: 1, idempotencyKey: 1 }, { unique: true });
processingJobSchema.index({ organizationId: 1, status: 1, createdAt: -1 });

export const ProcessingJob = mongoose.model('ProcessingJob', processingJobSchema);
