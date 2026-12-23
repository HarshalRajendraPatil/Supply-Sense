/**
 * Metadata and sensitive fields excluded from audit diffs so UI change logs
 * stay focused on meaningful business edits and never expose credential hashes.
 */
const IGNORED_DIFF_KEYS = new Set([
  '_id',
  '__v',
  'createdAt',
  'updatedAt',
  'passwordHash',
  'tokenHash',
  'replacedByHash',
]);

/**
 * Recursively converts raw snapshots (Dates, ObjectIds, Mongoose documents, arrays, objects)
 * into deterministic plain JSON-like values with sorted keys and ignored fields stripped.
 * @param {unknown} val
 * @returns {unknown}
 */
function normalizeValue(val) {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') {
    // Handle BSON ObjectIds and Mongoose subdocuments/documents before generic object traversal.
    if (typeof val.toHexString === 'function') return val.toHexString();
    if (typeof val.toObject === 'function') return normalizeValue(val.toObject());
    if (Array.isArray(val)) return val.map(normalizeValue);
    // Sort keys so downstream JSON comparisons are independent of property insertion order.
    const out = {};
    for (const key of Object.keys(val).sort()) {
      if (IGNORED_DIFF_KEYS.has(key)) continue;
      const next = normalizeValue(val[key]);
      if (next !== undefined) out[key] = next;
    }
    return out;
  }
  return val;
}

/**
 * Checks whether a value is a non-null, non-array object (dictionary).
 * @param {unknown} val
 * @returns {boolean}
 */
function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Compares two normalized values for deep structural equality.
 * Safe because `normalizeValue` sorts object keys beforehand.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
function areEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (typeof a === 'object') {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

/**
 * Flattens a nested plain object into dot-notation paths (e.g. `address.city`).
 * Caps recursion at depth 4 to keep diff entries readable and avoid runaway nesting.
 * @param {unknown} obj
 * @param {string} [prefix='']
 * @param {number} [depth=0]
 * @param {Record<string, unknown>} [out={}]
 * @returns {Record<string, unknown>}
 */
function flattenObject(obj, prefix = '', depth = 0, out = {}) {
  if (!isPlainObject(obj) || depth > 4) {
    if (prefix) out[prefix] = obj;
    return out;
  }
  const keys = Object.keys(obj);
  if (keys.length === 0) {
    if (prefix) out[prefix] = {};
    return out;
  }
  for (const key of keys) {
    if (IGNORED_DIFF_KEYS.has(key)) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    const val = obj[key];
    if (isPlainObject(val) && Object.keys(val).length > 0 && depth < 4) {
      flattenObject(val, path, depth + 1, out);
    } else if (val !== undefined) {
      out[path] = val;
    }
  }
  return out;
}

/**
 * Computes field-level changes between two audit log snapshots (`beforeState`, `afterState`).
 * Returns an ordered array of `{ field, before, after, changeType }`.
 *
 * @param {unknown} beforeRaw
 * @param {unknown} afterRaw
 * @returns {Array<{ field: string, before: unknown, after: unknown, changeType: 'added'|'removed'|'changed' }>}
 */
export function computeAuditChanges(beforeRaw, afterRaw) {
  const beforeNorm = normalizeValue(beforeRaw);
  const afterNorm = normalizeValue(afterRaw);

  if (beforeNorm == null && afterNorm == null) return [];

  const beforeFlat = isPlainObject(beforeNorm) ? flattenObject(beforeNorm) : {};
  const afterFlat = isPlainObject(afterNorm) ? flattenObject(afterNorm) : {};

  // Initial creation / append-only event without prior state
  if (beforeNorm == null && isPlainObject(afterNorm)) {
    return Object.keys(afterFlat).map((field) => ({
      field,
      before: null,
      after: afterFlat[field],
      changeType: 'added',
    }));
  }

  // Deletion / snapshot-only beforeState
  if (afterNorm == null && isPlainObject(beforeNorm)) {
    return Object.keys(beforeFlat).map((field) => ({
      field,
      before: beforeFlat[field],
      after: null,
      changeType: 'removed',
    }));
  }

  // Compare the sorted union of flattened keys from both snapshots.
  const allKeys = [...new Set([...Object.keys(beforeFlat), ...Object.keys(afterFlat)])].sort();
  const changes = [];
  for (const field of allKeys) {
    const hasBefore = Object.prototype.hasOwnProperty.call(beforeFlat, field);
    const hasAfter = Object.prototype.hasOwnProperty.call(afterFlat, field);
    const bVal = hasBefore ? beforeFlat[field] : undefined;
    const aVal = hasAfter ? afterFlat[field] : undefined;

    if (!hasBefore && hasAfter) {
      changes.push({ field, before: null, after: aVal, changeType: 'added' });
    } else if (hasBefore && !hasAfter) {
      changes.push({ field, before: bVal, after: null, changeType: 'removed' });
    } else if (!areEqual(bVal, aVal)) {
      changes.push({ field, before: bVal, after: aVal, changeType: 'changed' });
    }
  }
  return changes;
}

/**
 * Formats a single audit change value into a compact readable string.
 * Summarizes line-item arrays as `label: qty` pairs when those fields are present.
 * @param {unknown} value
 * @returns {string}
 */
export function formatAuditValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return value
      .map((item) => {
        if (isPlainObject(item)) {
          // Format PO/delivery/invoice line objects concisely as "SKU: qty".
          const label = item.sku || item.description || item.productId || '';
          const qty = item.quantityDelivered ?? item.quantity;
          if (label && qty !== undefined) return `${label}: ${qty}`;
          return JSON.stringify(item);
        }
        return String(item);
      })
      .join(', ');
  }
  if (isPlainObject(value)) {
    if (Object.keys(value).length === 0) return '{}';
    return JSON.stringify(value);
  }
  return String(value);
}
