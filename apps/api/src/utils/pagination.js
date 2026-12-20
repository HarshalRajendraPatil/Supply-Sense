/**
 * Builds standard paginated response envelope.
 * @param {object} params
 * @param {Array<unknown>} params.items
 * @param {number} params.total
 * @param {number} params.page
 * @param {number} params.limit
 */
export function buildPaginatedResponse({ items, total, page, limit }) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, limit)));
  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    },
  };
}

/**
 * Safely resolves MongoDB sort object from an allowlist of sortable field names.
 * @param {string|undefined} requestedField
 * @param {'asc'|'desc'} sortOrder
 * @param {readonly string[]} allowedFields
 * @param {Record<string, 1|-1>} fallback
 * @returns {Record<string, 1|-1>}
 */
export function resolveSort(requestedField, sortOrder, allowedFields, fallback = { createdAt: -1 }) {
  if (!requestedField || !allowedFields.includes(requestedField)) {
    return fallback;
  }
  return { [requestedField]: sortOrder === 'asc' ? 1 : -1 };
}
