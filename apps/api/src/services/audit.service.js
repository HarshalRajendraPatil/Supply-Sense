import { AuditLog } from '../database/models/index.js';

/**
 * Writes an append-only audit log entry (optionally inside a Mongoose session).
 * @param {object} entry
 * @param {string} entry.organizationId
 * @param {string|null} [entry.userId=null]
 * @param {string} entry.entityType
 * @param {string} [entry.entityId='']
 * @param {string} entry.action
 * @param {unknown} [entry.beforeState=null]
 * @param {unknown} [entry.afterState=null]
 * @param {string} [entry.correlationId='']
 * @param {import('mongoose').ClientSession|null} [session=null]
 */
export async function recordAuditLog(
  {
    organizationId,
    userId = null,
    entityType,
    entityId = '',
    action,
    beforeState = null,
    afterState = null,
    correlationId = '',
  },
  session = null,
) {
  const doc = {
    organizationId,
    userId,
    entityType,
    entityId: String(entityId || ''),
    action,
    beforeState,
    afterState,
    correlationId,
  };
  if (session) {
    await AuditLog.create([doc], { session });
  } else {
    await AuditLog.create(doc);
  }
}
