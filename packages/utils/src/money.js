/**
 * Currency metadata for integer minor-unit monetary calculations.
 * Authoritative money values are stored as integer minor units (e.g. paise, fils, cents)
 * to avoid floating-point rounding drift as required by PRD Section 9.4.
 */
const CURRENCY_DECIMALS = Object.freeze({
  INR: 2,
  AED: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  SAR: 2,
  SGD: 2,
  JPY: 0,
});

/**
 * Returns the minor-unit exponent for an ISO 4217 currency code.
 * @param {string} [currency='INR']
 * @returns {number}
 */
export function getCurrencyDecimals(currency = 'INR') {
  return CURRENCY_DECIMALS[String(currency).toUpperCase()] ?? 2;
}

/**
 * Converts a major-unit numeric amount (e.g., 240.50) to integer minor units (e.g., 24050).
 * @param {number|string} amountMajor
 * @param {string} [currency='INR']
 * @returns {number}
 */
export function toMinorUnits(amountMajor, currency = 'INR') {
  const num = Number(amountMajor);
  if (!Number.isFinite(num)) {
    throw new TypeError(`Invalid monetary amount: ${amountMajor}`);
  }
  const factor = 10 ** getCurrencyDecimals(currency);
  return Math.round(num * factor);
}

/**
 * Converts integer minor units (e.g., 24050) to major-unit decimal number (e.g., 240.5).
 * For display only — perform arithmetic in minor units.
 * @param {number} amountMinor
 * @param {string} [currency='INR']
 * @returns {number}
 */
export function fromMinorUnits(amountMinor, currency = 'INR') {
  const num = Number(amountMinor);
  if (!Number.isFinite(num)) {
    throw new TypeError(`Invalid monetary amount: ${amountMinor}`)
  }
  const factor = 10 ** getCurrencyDecimals(currency);
  return Number(amountMinor || 0) / factor;
}

/**
 * Computes line total in integer minor units with discount % and tax %.
 * @param {object} input
 * @param {number} input.quantity
 * @param {number} input.unitPriceMinor
 * @param {number} [input.discountPercent=0]
 * @param {number} [input.taxPercent=0]
 * @returns {{ subtotalMinor: number, discountMinor: number, taxableMinor: number, taxMinor: number, lineTotalMinor: number }}
 */
export function calculateLineTotalMinor({
  quantity,
  unitPriceMinor,
  discountPercent = 0,
  taxPercent = 0,
}) {
  const subtotalMinor = Math.round(quantity * unitPriceMinor);
  const discountMinor = Math.round((subtotalMinor * discountPercent) / 100);
  const taxableMinor = subtotalMinor - discountMinor;
  const taxMinor = Math.round((taxableMinor * taxPercent) / 100);
  const lineTotalMinor = taxableMinor + taxMinor;
  return { subtotalMinor, discountMinor, taxableMinor, taxMinor, lineTotalMinor };
}

/**
 * Formats an integer minor-unit amount for display using Intl.NumberFormat.
 * @param {number} amountMinor
 * @param {string} [currency='INR']
 * @param {string} [locale]
 * @returns {string}
 */
export function formatMoney(amountMinor, currency = 'INR', locale) {
  const code = String(currency || 'INR').toUpperCase();
  const resolvedLocale = locale || (code === 'INR' ? 'en-IN' : 'en-US');
  const decimals = getCurrencyDecimals(code);
  return new Intl.NumberFormat(resolvedLocale, {
    style: 'currency',
    currency: code,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(fromMinorUnits(amountMinor, code));
}
