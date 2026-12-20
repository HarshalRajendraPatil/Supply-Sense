import mongoose from 'mongoose';
import { OUTBOX_STATUSES } from '@supplysense/queue';

/**
 * Transactional outbox table — written inside MongoDB transactions so the BullMQ
 * outbox dispatcher can safely publish queued events without dual-write drift.
 * Supports atomic claim locking, exponential retry backoff, and dead-lettering.
 */
const outboxEventSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    eventType: { type: String, required: true },
    aggregateType: { type: String, required: true },
    aggregateId: { type: mongoose.Schema.Types.ObjectId, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: { type: String, enum: OUTBOX_STATUSES, default: 'pending' },
    publishedAt: { type: Date, default: null },
    attemptCount: { type: Number, default: 0, min: 0 },
    maxAttempts: { type: Number, default: 5, min: 1 },
    nextAttemptAt: { type: Date, default: Date.now },
    lockedAt: { type: Date, default: null },
    lockedBy: { type: String, default: null, maxlength: 120 },
    lastError: { type: String, default: null, maxlength: 500 },
  },
  { timestamps: true, collection: 'outboxEvents' },
);

outboxEventSchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1 });
outboxEventSchema.index({ publishedAt: 1, createdAt: 1 });

export const OutboxEvent = mongoose.model('OutboxEvent', outboxEventSchema);
