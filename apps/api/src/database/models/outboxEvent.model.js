import mongoose from 'mongoose';

/**
 * Transactional outbox table — written inside MongoDB transactions now so a future
 * BullMQ outbox dispatcher can safely publish queued events without dual-write drift.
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
    publishedAt: { type: Date, default: null },
    attemptCount: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'outboxEvents' },
);

outboxEventSchema.index({ publishedAt: 1, createdAt: 1 });

export const OutboxEvent = mongoose.model('OutboxEvent', outboxEventSchema);
