import crypto from 'node:crypto';
import { OUTBOX_EVENT_TYPES, QUEUES } from '@supplysense/queue';
import { Notification } from '../database/models/index.js';
import { enqueueJobWithOutbox } from './queue.service.js';

/**
 * Creates an in-app notification with unresolved-event deduplication (PRD Section 16.3)
 * and reports whether a brand-new row was inserted (`created: true`) vs deduplicated.
 */
export async function createNotificationWithMeta(
  { organizationId, userId = null, type, severity = 'info', title, message, link = '', dedupeKey = null },
  session = null,
) {
  if (dedupeKey) {
    const query = Notification.findOne({
      organizationId,
      dedupeKey,
      resolvedAt: null,
    });
    if (session) query.session(session);
    const existing = await query.lean();
    if (existing) return { notification: existing, created: false };
  }

  const doc = {
    organizationId,
    userId,
    type,
    severity,
    title,
    message,
    link,
    dedupeKey,
  };

  if (session) {
    const [created] = await Notification.create([doc], { session });
    return { notification: created, created: true };
  }
  try {
    const created = await Notification.create(doc);
    return { notification: created, created: true };
  } catch (err) {
    if (dedupeKey && err?.code === 11000) {
      const existing = await Notification.findOne({ organizationId, dedupeKey, resolvedAt: null }).lean();
      if (existing) return { notification: existing, created: false };
    }
    throw err;
  }
}

/**
 * Backwards-compatible helper returning only the notification document.
 */
export async function createNotification(input, session = null) {
  const { notification } = await createNotificationWithMeta(input, session);
  return notification;
}

/**
 * Resolves any open deduplicated notification matching `dedupeKey`.
 */
export async function resolveNotificationByKey(organizationId, dedupeKey, session = null) {
  if (!dedupeKey) return;
  const opts = session ? { session } : {};
  await Notification.updateMany(
    { organizationId, dedupeKey, resolvedAt: null },
    { $set: { resolvedAt: new Date() } },
    opts,
  );
}

/**
 * Queues a direct transactional email (`password_reset`, `org_invite`) on the
 * `notifications` BullMQ queue via the transactional outbox.
 */
export async function queueTransactionalEmail({
  organizationId,
  emailTemplate,
  to,
  templateData = {},
  idempotencyKey = null,
  correlationId = '',
  requestedByUserId = null,
  session = null,
}) {
  if (!organizationId || !to || !emailTemplate) return null;
  const key = idempotencyKey || `email-${emailTemplate}-${crypto.randomUUID().slice(0, 12)}`;
  return enqueueJobWithOutbox({
    organizationId,
    jobType: `email_${emailTemplate}`,
    bullmqQueue: QUEUES.NOTIFICATIONS,
    eventType: OUTBOX_EVENT_TYPES.NOTIFICATION_DISPATCH_REQUESTED,
    aggregateType: 'email',
    idempotencyKey: key,
    correlationId,
    requestedByUserId,
    safeMessage: `Queued ${emailTemplate.replaceAll('_', ' ')} email for delivery.`,
    payload: {
      emailTemplate,
      to,
      templateData,
      createInApp: false,
    },
    session,
  });
}

/**
 * Queues an operational alert email fan-out (`createInApp: false` because the in-app
 * Notification was already persisted inside the caller's MongoDB transaction).
 * Fails softly so email queue issues never roll back core inventory/delivery writes.
 */
export async function queueAlertEmail({
  organizationId,
  type,
  severity = 'warning',
  title,
  message,
  link = '',
  dedupeKey = null,
  correlationId = '',
}) {
  if (!organizationId || !type || !title) return null;
  try {
    const key = `alert-email-${type}-${crypto.randomUUID().slice(0, 10)}`;
    return await enqueueJobWithOutbox({
      organizationId,
      jobType: 'alert_email_dispatch',
      bullmqQueue: QUEUES.NOTIFICATIONS,
      eventType: OUTBOX_EVENT_TYPES.NOTIFICATION_DISPATCH_REQUESTED,
      aggregateType: 'notification',
      idempotencyKey: key,
      correlationId,
      safeMessage: `Queued ${type.replaceAll('_', ' ')} email alert fan-out.`,
      payload: {
        emailTemplate: 'alert',
        createInApp: false,
        type,
        severity,
        title,
        message,
        link,
        dedupeKey,
      },
    });
  } catch {
    return null;
  }
}
