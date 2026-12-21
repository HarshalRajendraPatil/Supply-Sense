import { objectIdSchema } from '@supplysense/contracts';
import { badRequest, notFound } from './AppError.js';

/**
 * Validates that a string is a 24-character hex MongoDB ObjectId.
 * Throws a consistent 400 AppError otherwise.
 * @param {string} id
 * @param {string} [label='resource']
 * @returns {string}
 */
export function assertObjectId(id, label = 'resource') {
  const parsed = objectIdSchema.safeParse(id);
  if (!parsed.success) {
    throw badRequest(`Invalid ${label} ID`, 'INVALID_ID');
  }
  return parsed.data;
}

/**
 * Loads a tenant-scoped document by `_id` and `organizationId` or throws 404.
 * Guarantees cross-tenant IDs can never be read or linked.
 * @param {import('mongoose').Model<any>} Model
 * @param {string} organizationId
 * @param {string} id
 * @param {object} [options]
 * @param {string} [options.label]
 * @param {boolean} [options.lean=true]
 * @param {import('mongoose').ClientSession|null} [options.session=null]
 * @param {string} [options.select]
 * @param {object} [options.extraFilter]
 */
export async function findTenantEntityOrThrow(
  Model,
  organizationId,
  id,
  { label = 'Record', lean = true, session = null, select = undefined, extraFilter = {} } = {},
) {
  assertObjectId(id, label.toLowerCase());
  const query = Model.findOne({ _id: id, organizationId, ...extraFilter });
  if (select) query.select(select);
  if (session) query.session(session);
  const doc = lean ? await query.lean() : await query;
  if (!doc) {
    throw notFound(`${label} not found in organization`);
  }
  return doc;
}

/**
 * Verifies a set of referenced IDs all exist inside the given organization.
 * @param {import('mongoose').Model<any>} Model
 * @param {string} organizationId
 * @param {Array<string>} ids
 * @param {string} [label='record']
 */
export async function assertAllExistInOrg(Model, organizationId, ids, label = 'record', session = null) {
  const uniqueIds = [...new Set(ids.filter(Boolean).map(String))];
  if (uniqueIds.length === 0) return;
  for (const id of uniqueIds) assertObjectId(id, label);
  const query = Model.countDocuments({
    _id: { $in: uniqueIds },
    organizationId,
  });
  if (session) query.session(session);
  const count = await query;
  if (count !== uniqueIds.length) {
    throw badRequest(`One or more ${label} references do not belong to your organization`);
  }
}
