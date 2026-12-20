import { Notification } from '../database/models/index.js';

/**
 * Creates an in-app notification with unresolved-event deduplication (PRD Section 16.3).
 * @param {object} input
 * @param {string} input.organizationId
 * @param {string|null} [input.userId=null]
 * @param {string} input.type
 * @param {'info'|'warning'|'critical'} [input.severity='info']
 * @param {string} input.title
 * @param {string} input.message
 * @param {string} [input.link='']
 * @param {string|null} [input.dedupeKey=null]
 * @param {import('mongoose').ClientSession|null} [session=null]
 */
export async function createNotification(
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
    if (existing) return existing;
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
    return created;
  }
  return Notification.create(doc);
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
