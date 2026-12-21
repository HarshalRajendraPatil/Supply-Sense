import mongoose from 'mongoose';
import { NOTIFICATION_TYPES } from '@supplysense/contracts';

const notificationSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'info' },
    title: { type: String, required: true, maxlength: 180 },
    message: { type: String, required: true, maxlength: 600 },
    link: { type: String, default: '' },
    dedupeKey: { type: String, default: null },
    isRead: { type: Boolean, default: false },
    readByUserIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
    readAt: { type: Date, default: null },
    resolvedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'notifications' },
);

notificationSchema.index({ organizationId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index(
  { organizationId: 1, dedupeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { dedupeKey: { $type: 'string' }, resolvedAt: null },
    name: 'uniq_org_active_dedupe_key',
  },
);

export const Notification = mongoose.model('Notification', notificationSchema);
