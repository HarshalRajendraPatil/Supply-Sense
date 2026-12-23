import { calculateLineTotalMinor } from './money.js';

// Tolerance for floating-point comparisons on quantities, discounts, and tax percentages.
const EPS = 1e-6;

/**
 * Rounds a numeric value to 4 decimal places to prevent floating-point noise in quantities/rates.
 * @param {number|string} val
 * @returns {number}
 */
function roundNum(val) {
  return Number(Number(val || 0).toFixed(4));
}

/**
 * Extracts a string ID from a raw ObjectId/string or a populated Mongoose/plain object.
 * @param {unknown} ref
 * @returns {string|null}
 */
function getId(ref) {
  if (!ref) return null;
  if (typeof ref === 'object') return String(ref._id || ref.id || '');
  return String(ref);
}

/**
 * Builds a stable matching key for a line item so PO and invoice lines can be paired.
 * Uses canonical `productId` when available; otherwise falls back to normalized description text.
 * @param {object} item
 * @returns {string}
 */
function getLineMatchKey(item) {
  const pid = getId(item.productId);
  if (pid) return `prod:${pid}`;
  const desc = String(item.description || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return `desc:${desc}`;
}

/**
 * Groups and merges line items that share the same matching key (e.g. duplicate SKUs on one document).
 * Computes a quantity-weighted average unit price and sums line totals in integer minor units.
 * @param {Array<object>} [items=[]]
 * @returns {Map<string, object>}
 */
function aggregateLines(items = []) {
  const map = new Map();
  for (const item of items) {
    const key = getLineMatchKey(item);
    // Support both populated product objects and raw productId references.
    const prodObj = item.productId && typeof item.productId === 'object' ? item.productId : null;
    const qty = roundNum(item.quantity || 0);
    const unitPriceMinor = Number(item.unitPriceMinor || 0);
    const discountPercent = roundNum(item.discountPercent || 0);
    const taxPercent = roundNum(item.taxPercent || 0);
    const computed = calculateLineTotalMinor({
      quantity: qty,
      unitPriceMinor,
      discountPercent,
      taxPercent,
    });
    // Prefer a pre-persisted line total when provided; otherwise derive it from qty/price/discount/tax.
    const lineTotalMinor =
      item.lineTotalMinor !== undefined && item.lineTotalMinor !== null
        ? Number(item.lineTotalMinor)
        : computed.lineTotalMinor;

    const existing = map.get(key);
    if (existing) {
      // Merge duplicate lines using a quantity-weighted average unit price.
      const nextQty = roundNum(existing.quantity + qty);
      const weightedPrice =
        nextQty > 0
          ? Math.round((existing.unitPriceMinor * existing.quantity + unitPriceMinor * qty) / nextQty)
          : unitPriceMinor;
      existing.quantity = nextQty;
      existing.unitPriceMinor = weightedPrice;
      existing.lineTotalMinor += lineTotalMinor;
      if (!existing.sku && prodObj?.sku) existing.sku = prodObj.sku;
      if (item.description && !existing.description.includes(item.description)) {
        existing.description = `${existing.description}; ${item.description}`;
      }
      // Flag when merged lines carried differing discount or tax percentages.
      if (Math.abs(existing.discountPercent - discountPercent) > EPS) {
        existing.hasMixedDiscount = true;
      }
      if (Math.abs(existing.taxPercent - taxPercent) > EPS) {
        existing.hasMixedTax = true;
      }
    } else {
      map.set(key, {
        key,
        productId: getId(item.productId),
        sku: prodObj?.sku || item.sku || '',
        description: String(item.description || prodObj?.canonicalName || 'Item').trim(),
        unit: item.unit || prodObj?.baseUnit || 'unit',
        quantity: qty,
        unitPriceMinor,
        discountPercent,
        taxPercent,
        lineTotalMinor,
        hasMixedDiscount: false,
        hasMixedTax: false,
      });
    }
  }
  return map;
}

/**
 * Compares a supplier invoice (persisted or draft preview) against its linked Purchase Order.
 * Matches lines by canonical `productId` first, then normalized description for unlinked lines.
 * All monetary diffs are computed in integer minor units and nulled out on currency mismatch.
 * @param {object|null|undefined} invoice
 * @param {object|null|undefined} po
 * @returns {object|null}
 */
export function computeInvoicePoComparison(invoice, po) {
  if (!invoice || !po) return null;

  const poCurrency = po.currency || 'INR';
  const invoiceCurrency = invoice.currency || poCurrency;
  const currencyMismatch = poCurrency !== invoiceCurrency;

  const poSupplierId = getId(po.supplierId || po.supplier);
  const invSupplierId = getId(invoice.supplierId || invoice.supplier);
  const supplierMismatch = Boolean(poSupplierId && invSupplierId && poSupplierId !== invSupplierId);

  const poSubtotalMinor = Number(po.subtotalMinor || 0);
  const poTaxMinor = Number(po.taxMinor || 0);
  const poTotalMinor = Number(po.totalAmountMinor || 0);

  const invSubtotalMinor = Number(invoice.subtotalMinor || 0);
  const invTaxMinor = Number(invoice.taxMinor || 0);
  const invTotalMinor = Number(invoice.totalAmountMinor || 0);

  // Skip cross-currency subtraction because minor units are not directly comparable across currencies.
  const subtotalDiffMinor = currencyMismatch ? null : invSubtotalMinor - poSubtotalMinor;
  const taxDiffMinor = currencyMismatch ? null : invTaxMinor - poTaxMinor;
  const totalDiffMinor = currencyMismatch ? null : invTotalMinor - poTotalMinor;

  const poLines = aggregateLines(po.lineItems || []);
  const invLines = aggregateLines(invoice.lineItems || []);
  const allKeys = new Set([...poLines.keys(), ...invLines.keys()]);

  const lines = [];
  const counts = {
    matched: 0,
    priceVariance: 0,
    qtyVariance: 0,
    bothVariance: 0,
    extraOnInvoice: 0,
    missingFromInvoice: 0,
  };

  for (const key of allKeys) {
    const poLine = poLines.get(key) || null;
    const invLine = invLines.get(key) || null;

    // Present on the PO, absent on the invoice.
    if (poLine && !invLine) {
      counts.missingFromInvoice += 1;
      lines.push({
        key,
        productId: poLine.productId,
        sku: poLine.sku,
        description: poLine.description,
        unit: poLine.unit,
        status: 'missing_from_invoice',
        poQuantity: poLine.quantity,
        invoiceQuantity: 0,
        quantityDiff: roundNum(-poLine.quantity),
        poUnitPriceMinor: poLine.unitPriceMinor,
        invoiceUnitPriceMinor: null,
        unitPriceDiffMinor: null,
        poDiscountPercent: poLine.discountPercent,
        invoiceDiscountPercent: null,
        poTaxPercent: poLine.taxPercent,
        invoiceTaxPercent: null,
        poLineTotalMinor: poLine.lineTotalMinor,
        invoiceLineTotalMinor: 0,
        lineTotalDiffMinor: currencyMismatch ? null : -poLine.lineTotalMinor,
      });
      continue;
    }

    // Billed on the invoice, not found on the PO.
    if (!poLine && invLine) {
      counts.extraOnInvoice += 1;
      lines.push({
        key,
        productId: invLine.productId,
        sku: invLine.sku,
        description: invLine.description,
        unit: invLine.unit,
        status: 'not_on_po',
        poQuantity: 0,
        invoiceQuantity: invLine.quantity,
        quantityDiff: invLine.quantity,
        poUnitPriceMinor: null,
        invoiceUnitPriceMinor: invLine.unitPriceMinor,
        unitPriceDiffMinor: null,
        poDiscountPercent: null,
        invoiceDiscountPercent: invLine.discountPercent,
        poTaxPercent: null,
        invoiceTaxPercent: invLine.taxPercent,
        poLineTotalMinor: 0,
        invoiceLineTotalMinor: invLine.lineTotalMinor,
        lineTotalDiffMinor: currencyMismatch ? null : invLine.lineTotalMinor,
      });
      continue;
    }

    // Present on both documents — check quantity and price/discount/tax differences.
    const quantityDiff = roundNum(invLine.quantity - poLine.quantity);
    const hasQtyDiff = Math.abs(quantityDiff) > EPS;
    const unitPriceDiffMinor = currencyMismatch ? null : invLine.unitPriceMinor - poLine.unitPriceMinor;
    const hasPriceDiff =
      currencyMismatch ||
      Math.abs(invLine.unitPriceMinor - poLine.unitPriceMinor) > 0 ||
      Math.abs(invLine.discountPercent - poLine.discountPercent) > EPS ||
      Math.abs(invLine.taxPercent - poLine.taxPercent) > EPS;

    let status = 'matched';
    if (hasQtyDiff && hasPriceDiff) {
      status = 'both_variance';
      counts.bothVariance += 1;
    } else if (hasQtyDiff) {
      status = 'qty_variance';
      counts.qtyVariance += 1;
    } else if (hasPriceDiff) {
      status = 'price_variance';
      counts.priceVariance += 1;
    } else {
      counts.matched += 1;
    }

    lines.push({
      key,
      productId: invLine.productId || poLine.productId,
      sku: invLine.sku || poLine.sku,
      description: invLine.description || poLine.description,
      unit: invLine.unit || poLine.unit,
      status,
      poQuantity: poLine.quantity,
      invoiceQuantity: invLine.quantity,
      quantityDiff,
      poUnitPriceMinor: poLine.unitPriceMinor,
      invoiceUnitPriceMinor: invLine.unitPriceMinor,
      unitPriceDiffMinor,
      poDiscountPercent: poLine.discountPercent,
      invoiceDiscountPercent: invLine.discountPercent,
      poTaxPercent: poLine.taxPercent,
      invoiceTaxPercent: invLine.taxPercent,
      poLineTotalMinor: poLine.lineTotalMinor,
      invoiceLineTotalMinor: invLine.lineTotalMinor,
      lineTotalDiffMinor: currencyMismatch ? null : invLine.lineTotalMinor - poLine.lineTotalMinor,
    });
  }

  const varianceCount =
    counts.priceVariance +
    counts.qtyVariance +
    counts.bothVariance +
    counts.extraOnInvoice +
    counts.missingFromInvoice;

  // Build human-readable summary lines for display in invoice review modals.
  const summary = [];
  if (currencyMismatch) summary.push(`Currency mismatch: PO is ${poCurrency}, invoice is ${invoiceCurrency}.`);
  if (supplierMismatch) summary.push('Supplier on invoice differs from PO supplier.');
  if (counts.priceVariance > 0) summary.push(`${counts.priceVariance} item(s) have unit price, discount, or tax differences.`);
  if (counts.qtyVariance > 0) summary.push(`${counts.qtyVariance} item(s) have quantity differences.`);
  if (counts.bothVariance > 0) summary.push(`${counts.bothVariance} item(s) differ in both quantity and price/tax.`);
  if (counts.extraOnInvoice > 0) summary.push(`${counts.extraOnInvoice} invoiced item(s) are not listed on the PO.`);
  if (counts.missingFromInvoice > 0) summary.push(`${counts.missingFromInvoice} PO item(s) are missing from this invoice.`);

  // Roll up document-level status; currency mismatch takes priority over line variances.
  let overallStatus = 'matched';
  if (currencyMismatch) overallStatus = 'currency_mismatch';
  else if (varianceCount > 0 || supplierMismatch || (totalDiffMinor !== null && totalDiffMinor !== 0)) {
    overallStatus = 'has_variance';
  }

  return {
    purchaseOrderId: getId(po),
    orderNumber: po.orderNumber || '',
    poStatus: po.status || '',
    poCurrency,
    invoiceCurrency,
    currencyMismatch,
    supplierMismatch,
    poSubtotalMinor,
    poTaxMinor,
    poTotalMinor,
    invoiceSubtotalMinor: invSubtotalMinor,
    invoiceTaxMinor: invTaxMinor,
    invoiceTotalMinor: invTotalMinor,
    subtotalDiffMinor,
    taxDiffMinor,
    totalDiffMinor,
    overallStatus,
    varianceCount,
    counts,
    summary,
    lines,
  };
}
