/**
 * Normalizes a product SKU for case-insensitive uniqueness per organization.
 * @param {string} sku
 * @returns {string}
 */
export function normalizeSku(sku) {
  return String(sku ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-');
}

/**
 * Normalizes an invoice or purchase-order number for duplicate detection.
 * @param {string} identifier
 * @returns {string}
 */
export function normalizeDocumentIdentifier(identifier) {
  const trimmed = String(identifier ?? '').trim().toUpperCase();
  const normalized = trimmed.replace(/[\s/\\]+/g, '-').replace(/[^A-Z0-9-]/g, '');
  return normalized || trimmed;
}

/**
 * Normalizes a quoted supplier unit price into per-base-unit minor units
 * (accounting for packQuantity per PRD Section 5.7.4).
 * @param {number} quotedPriceMinor
 * @param {number} [packQuantity=1]
 * @returns {number}
 */
export function normalizeUnitPriceMinor(quotedPriceMinor, packQuantity = 1) {
  const safePack = Number(packQuantity) > 0 ? Number(packQuantity) : 1;
  return Math.round(Number(quotedPriceMinor) / safePack);
}

/**
 * Escapes special RegExp characters for safe case-insensitive MongoDB search queries.
 * @param {string} input
 * @returns {string}
 */
export function escapeRegExp(input) {
  return String(input ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Normalizes an email address to trimmed lowercase.
 * @param {string} email
 * @returns {string}
 */
export function normalizeEmail(email) {
  return String(email ?? '').trim().toLowerCase();
}
