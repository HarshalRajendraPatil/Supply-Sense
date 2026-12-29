/**
 * Tenant-scoped entity resolution (Phase C Chunk 2).
 *
 * Python extracts stateless structured entities (`document_number`, `supplier_name`,
 * `supplier_code`, `supplier_tax_id`, `line_items[]`, etc.) without touching MongoDB.
 * Node resolves those hints strictly inside `organizationId` against active
 * `Supplier`, `Product`, `SupplierProduct`, `PurchaseOrder`, and `Warehouse` records
 * using tiered deterministic + fuzzy matching so reviewers only need to verify or
 * override low-confidence fields rather than typing the entire form from scratch.
 */
import { CURRENCIES, PRODUCT_UNITS } from '@supplysense/contracts';

const SUPPLIER_FUZZY_THRESHOLD = 0.68;
const SUPPLIER_CANDIDATE_THRESHOLD = 0.25;
const PRODUCT_FUZZY_THRESHOLD = 0.50;
const PRODUCT_CANDIDATE_THRESHOLD = 0.28;
const PRODUCT_REVIEW_THRESHOLD = 0.78;
const SUPPLIER_STOP_WORDS = new Set([
  'pvt',
  'private',
  'ltd',
  'limited',
  'llc',
  'llp',
  'inc',
  'corp',
  'corporation',
  'co',
  'company',
  'trading',
  'enterprises',
]);
const PRODUCT_UNITS_SET = new Set(PRODUCT_UNITS);
const CURRENCIES_SET = new Set(CURRENCIES);

function normalizeAlnum(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normalizeCode(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function homoglyphFold(value) {
  return normalizeCode(value)
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/S/g, '5')
    .replace(/B/g, '8');
}

function tokenize(value, { dropStopWords = false } = {}) {
  const tokens = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (!dropStopWords) return tokens;
  const filtered = tokens.filter((t) => !SUPPLIER_STOP_WORDS.has(t));
  return filtered.length > 0 ? filtered : tokens;
}

function diceBigrams(a, b) {
  const s1 = normalizeAlnum(a);
  const s2 = normalizeAlnum(b);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;

  const counts = new Map();
  for (let i = 0; i < s1.length - 1; i += 1) {
    const bg = s1.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < s2.length - 1; i += 1) {
    const bg = s2.slice(i, i + 2);
    const left = counts.get(bg) || 0;
    if (left > 0) {
      overlap += 1;
      counts.set(bg, left - 1);
    }
  }
  return (2 * overlap) / (s1.length - 1 + s2.length - 1);
}

/**
 * Combined token Jaccard, containment (handles OCR truncation), and character Dice similarity.
 */
export function scoreTextSimilarity(query, candidate, { dropStopWords = false } = {}) {
  const qNorm = normalizeAlnum(query);
  const cNorm = normalizeAlnum(candidate);
  if (!qNorm || !cNorm) return 0;
  if (qNorm === cNorm) return 1;

  const qTokens = new Set(tokenize(query, { dropStopWords }));
  const cTokens = new Set(tokenize(candidate, { dropStopWords }));
  let intersection = 0;
  for (const tok of qTokens) {
    if (cTokens.has(tok)) intersection += 1;
  }
  const unionSize = qTokens.size + cTokens.size - intersection;
  const jaccard = unionSize > 0 ? intersection / unionSize : 0;
  const containment = qTokens.size > 0 && cTokens.size > 0
    ? intersection / Math.min(qTokens.size, cTokens.size)
    : 0;
  const dice = diceBigrams(query, candidate);

  // Prefix bonus for OCR-truncated names like "Solenoid Valve 1/2 Brass (HydroPe"
  const shorter = Math.min(qNorm.length, cNorm.length);
  const prefixBonus = shorter >= 10 && (cNorm.startsWith(qNorm) || qNorm.startsWith(cNorm)) ? 0.12 : 0;

  return Math.min(1, Math.max(0, 0.35 * jaccard + 0.35 * containment + 0.30 * dice + prefixBonus));
}

function getId(record) {
  if (!record) return null;
  return String(record._id || record.id || '');
}

/**
 * Matches an extracted supplier strictly within the organization's active supplier list.
 */
export function resolveSupplierMatch({ entities, rawText = '', suppliers = [] }) {
  const active = suppliers.filter((s) => s.status !== 'archived');
  const pool = active.length > 0 ? active : suppliers;
  if (pool.length === 0) {
    return { supplier: null, matchMethod: 'unmatched', confidence: 0, candidates: [] };
  }

  const extTaxId = normalizeCode(entities?.supplierTaxId);
  const buyerTaxId = normalizeCode(entities?.buyerTaxId);
  const extCode = normalizeCode(entities?.supplierCode);
  const extName = String(entities?.supplierName || '').trim();
  const rawUpperCompact = normalizeCode(rawText);

  const rankedCandidates = extName
    ? pool
        .map((s) => {
          const nameScore = scoreTextSimilarity(extName, s.name, { dropStopWords: true });
          const codeBonus =
            extCode && s.code && normalizeCode(s.code).slice(0, 5) === extCode.slice(0, 5) ? 0.12 : 0;
          return {
            supplier: s,
            score: Math.min(1, nameScore + codeBonus),
          };
        })
        .filter((c) => c.score >= SUPPLIER_CANDIDATE_THRESHOLD)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map((c) => ({
          id: getId(c.supplier),
          name: c.supplier.name,
          code: c.supplier.code || '',
          score: Number(c.score.toFixed(3)),
        }))
    : [];

  // 1. Exact supplier tax ID / GSTIN
  if (extTaxId && extTaxId !== buyerTaxId) {
    const exactTax = pool.find((s) => normalizeCode(s.taxId) === extTaxId);
    if (exactTax) {
      return { supplier: exactTax, matchMethod: 'tax_id', confidence: 0.99, candidates: [] };
    }
  }

  // 2. Exact supplier code
  if (extCode) {
    const exactCode = pool.find((s) => s.code && normalizeCode(s.code) === extCode);
    if (exactCode) {
      return { supplier: exactCode, matchMethod: 'code', confidence: 0.97, candidates: [] };
    }
    const foldedCode = homoglyphFold(extCode);
    const fuzzyCode = pool.find((s) => s.code && homoglyphFold(s.code) === foldedCode);
    if (fuzzyCode) {
      return { supplier: fuzzyCode, matchMethod: 'code_fuzzy', confidence: 0.88, candidates: [] };
    }
  }

  // 3. Exact normalized supplier name
  if (extName) {
    const normExtName = normalizeAlnum(extName);
    const exactName = pool.find((s) => normalizeAlnum(s.name) === normExtName);
    if (exactName) {
      return { supplier: exactName, matchMethod: 'name_exact', confidence: 0.95, candidates: [] };
    }

    // 4. Fuzzy supplier name scoring
    const top = rankedCandidates[0];
    if (top && top.score >= SUPPLIER_FUZZY_THRESHOLD) {
      const matched = pool.find((s) => getId(s) === top.id);
      return {
        supplier: matched,
        matchMethod: 'name_fuzzy',
        confidence: Number(Math.min(0.92, top.score).toFixed(4)),
        candidates: rankedCandidates.filter((c) => c.id !== top.id),
      };
    }
  }

  // 5. Fallback scan over raw text for any known org supplier code, taxId, or full name
  if (rawUpperCompact) {
    const byRawTax = pool.find((s) => {
      const t = normalizeCode(s.taxId);
      return t.length >= 10 && t !== buyerTaxId && rawUpperCompact.includes(t);
    });
    if (byRawTax) {
      return { supplier: byRawTax, matchMethod: 'tax_id_raw', confidence: 0.90, candidates: [] };
    }
    const byRawCode = pool.find((s) => {
      const c = normalizeCode(s.code);
      return c.length >= 5 && rawUpperCompact.includes(c);
    });
    if (byRawCode) {
      return { supplier: byRawCode, matchMethod: 'code_raw', confidence: 0.85, candidates: [] };
    }
    const byRawName = pool.find((s) => {
      const n = normalizeAlnum(s.name);
      return n.length >= 8 && rawUpperCompact.includes(n.toUpperCase());
    });
    if (byRawName) {
      return { supplier: byRawName, matchMethod: 'name_raw', confidence: 0.82, candidates: [] };
    }
  }

  return { supplier: null, matchMethod: 'unmatched', confidence: 0, candidates: rankedCandidates };
}

/**
 * Matches a single extracted line item against org `Product` and `SupplierProduct` records.
 */
export function resolveProductMatch({
  line,
  matchedSupplierId = null,
  products = [],
  supplierProducts = [],
}) {
  const active = products.filter((p) => p.status !== 'archived');
  const pool = active.length > 0 ? active : products;
  if (pool.length === 0) {
    return { product: null, matchMethod: 'unmatched', confidence: 0 };
  }

  const productById = new Map(pool.map((p) => [getId(p), p]));
  const extSku = normalizeCode(line?.sku);
  const extDesc = String(line?.description || '').trim();
  const extDescCompact = normalizeCode(extDesc);

  // 1. Exact SKU match (explicit column)
  if (extSku) {
    const exactSku = pool.find((p) => normalizeCode(p.sku) === extSku);
    if (exactSku) {
      return { product: exactSku, matchMethod: 'sku', confidence: 0.98 };
    }
    // Homoglyph-folded SKU fallback (e.g. OCR O vs 0, I vs 1)
    const folded = homoglyphFold(extSku);
    const fuzzySku = pool.find((p) => homoglyphFold(p.sku) === folded);
    if (fuzzySku) {
      return { product: fuzzySku, matchMethod: 'sku_fuzzy', confidence: 0.90 };
    }
  }

  // 2. Known org SKU embedded inside description text
  if (extDescCompact.length >= 5) {
    const embedded = pool.find((p) => {
      const skuNorm = normalizeCode(p.sku);
      return skuNorm.length >= 5 && extDescCompact.includes(skuNorm);
    });
    if (embedded) {
      return { product: embedded, matchMethod: 'sku_in_description', confidence: 0.94 };
    }
  }

  // 3. Supplier-specific SKU/code match (`SupplierProduct.supplierProductCode`)
  const scopedOffers = matchedSupplierId
    ? supplierProducts.filter((sp) => String(sp.supplierId) === String(matchedSupplierId))
    : supplierProducts;

  if (extSku) {
    const offerHit =
      scopedOffers.find((sp) => sp.supplierProductCode && normalizeCode(sp.supplierProductCode) === extSku) ||
      supplierProducts.find((sp) => sp.supplierProductCode && normalizeCode(sp.supplierProductCode) === extSku);
    if (offerHit) {
      const prod = productById.get(String(offerHit.productId));
      if (prod) {
        return { product: prod, matchMethod: 'supplier_sku', confidence: 0.95 };
      }
    }
  }

  // 4. Exact canonicalName or supplierProductName match
  if (extDesc) {
    const normDesc = normalizeAlnum(extDesc);
    const exactName = pool.find((p) => normalizeAlnum(p.canonicalName) === normDesc);
    if (exactName) {
      return { product: exactName, matchMethod: 'name_exact', confidence: 0.92 };
    }
    const exactOfferName = scopedOffers.find(
      (sp) => sp.supplierProductName && normalizeAlnum(sp.supplierProductName) === normDesc,
    );
    if (exactOfferName) {
      const prod = productById.get(String(exactOfferName.productId));
      if (prod) {
        return { product: prod, matchMethod: 'supplier_name_exact', confidence: 0.90 };
      }
    }

    // 5. Fuzzy token + bigram description similarity across products and supplier aliases
    const bestByProductId = new Map();
    const recordScore = (prod, score, source) => {
      const pid = getId(prod);
      const prev = bestByProductId.get(pid);
      if (!prev || score > prev.score) {
        bestByProductId.set(pid, { product: prod, score, source });
      }
    };
    for (const p of pool) {
      const names = [p.canonicalName, p.modelNumber, p.sku].filter(Boolean);
      for (const candName of names) {
        recordScore(p, scoreTextSimilarity(extDesc, candName), 'name_fuzzy');
      }
      if (extSku) {
        const skuScore = diceBigrams(extSku, p.sku);
        if (skuScore >= 0.45) recordScore(p, skuScore * 0.9, 'sku_similar');
      }
    }
    for (const sp of scopedOffers) {
      const prod = productById.get(String(sp.productId));
      if (!prod || !sp.supplierProductName) continue;
      recordScore(
        prod,
        Math.min(1, scoreTextSimilarity(extDesc, sp.supplierProductName) + 0.03),
        'supplier_name_fuzzy',
      );
    }
    const ranked = [...bestByProductId.values()].sort((a, b) => b.score - a.score);
    const topCandidates = ranked
      .filter((entry) => entry.score >= PRODUCT_CANDIDATE_THRESHOLD)
      .slice(0, 3)
      .map((entry) => ({
        id: getId(entry.product),
        sku: entry.product.sku,
        canonicalName: entry.product.canonicalName,
        score: Number(entry.score.toFixed(3)),
      }));

    const best = ranked[0];
    if (best && best.score >= PRODUCT_FUZZY_THRESHOLD) {
      return {
        product: best.product,
        matchMethod: best.source,
        confidence: Number(Math.min(0.91, best.score).toFixed(4)),
        candidates: topCandidates.filter((c) => c.id !== getId(best.product)),
      };
    }
    return { product: null, matchMethod: 'unmatched', confidence: 0, candidates: topCandidates };
  }

  return { product: null, matchMethod: 'unmatched', confidence: 0, candidates: [] };
}

export function resolvePurchaseOrderMatch({
  poReference = '',
  matchedSupplierId = null,
  purchaseOrders = [],
  documentType = 'invoice',
}) {
  const refNorm = normalizeCode(poReference);
  if (!refNorm) {
    return { purchaseOrder: null, status: 'none', message: '' };
  }
  const matches = purchaseOrders.filter((po) => normalizeCode(po.orderNumber) === refNorm);
  if (matches.length === 0) {
    return {
      purchaseOrder: null,
      status: 'not_found',
      message: `Referenced PO "${poReference}" was not found in active purchase orders.`,
    };
  }

  let candidate = matches[0];
  if (matchedSupplierId) {
    const sameSupplier = matches.find((po) => String(po.supplierId) === String(matchedSupplierId));
    if (!sameSupplier) {
      return {
        purchaseOrder: null,
        status: 'supplier_mismatch',
        message: `Referenced PO "${poReference}" belongs to a different supplier, so it was not auto-linked.`,
      };
    }
    candidate = sameSupplier;
  }

  if (
    documentType === 'delivery_receipt' &&
    !['confirmed', 'partially_received'].includes(candidate.status)
  ) {
    return {
      purchaseOrder: null,
      status: 'ineligible_status',
      message: `Referenced PO "${candidate.orderNumber}" is "${candidate.status}". Only confirmed or partially received POs can accept delivery receipts.`,
    };
  }

  return { purchaseOrder: candidate, status: 'matched', message: '' };
}

export function resolveWarehouseMatch({ warehouseName = '', warehouses = [] }) {
  if (!warehouseName || warehouses.length === 0) return null;
  const active = warehouses.filter((w) => w.status !== 'archived');
  const pool = active.length > 0 ? active : warehouses;
  const norm = normalizeAlnum(warehouseName);
  const exact = pool.find((w) => normalizeAlnum(w.name) === norm || normalizeAlnum(w.code) === norm);
  if (exact) return exact;
  const scored = pool
    .map((w) => ({ w, score: scoreTextSimilarity(warehouseName, w.name) }))
    .sort((a, b) => b.score - a.score);
  return scored[0]?.score >= 0.65 ? scored[0].w : null;
}

function safeUnit(rawUnit, matchedProduct) {
  const lowered = String(rawUnit || '').toLowerCase();
  if (PRODUCT_UNITS_SET.has(lowered) && (lowered !== 'unit' || !matchedProduct?.baseUnit)) {
    return lowered;
  }
  if (matchedProduct?.baseUnit && PRODUCT_UNITS_SET.has(matchedProduct.baseUnit)) {
    return matchedProduct.baseUnit;
  }
  return PRODUCT_UNITS_SET.has(lowered) ? lowered : 'unit';
}

/**
 * Pure builder combining Python Chunk 2 `entities` with tenant catalog matches
 * into the exact `Document.extraction` shape consumed by MongoDB and the Review Form.
 */
export function buildAutoFillExtraction({
  entities,
  ocrRawText = '',
  documentType = 'invoice',
  defaultCurrency = 'INR',
  suppliers = [],
  products = [],
  supplierProducts = [],
  purchaseOrders = [],
  warehouses = [],
  now = new Date(),
}) {
  const supplierRes = resolveSupplierMatch({ entities, rawText: ocrRawText, suppliers });
  const matchedSupplierId = supplierRes.supplier ? getId(supplierRes.supplier) : null;

  const poRes = ['invoice', 'delivery_receipt'].includes(documentType)
    ? resolvePurchaseOrderMatch({
        poReference: entities?.poReference,
        matchedSupplierId,
        purchaseOrders,
        documentType,
      })
    : { purchaseOrder: null, status: 'none', message: '' };
  const matchedPo = poRes.purchaseOrder;

  const matchedWarehouse = resolveWarehouseMatch({
    warehouseName: entities?.warehouseName,
    warehouses,
  });

  const resolvedCurrency =
    entities?.currency && CURRENCIES_SET.has(entities.currency.toUpperCase())
      ? entities.currency.toUpperCase()
      : supplierRes.supplier?.defaultCurrency && CURRENCIES_SET.has(supplierRes.supplier.defaultCurrency)
        ? supplierRes.supplier.defaultCurrency
        : CURRENCIES_SET.has(defaultCurrency)
          ? defaultCurrency
          : 'INR';

  const resolvedLineItems = (entities?.lineItems || []).map((line) => {
    const match = resolveProductMatch({
      line,
      matchedSupplierId,
      products,
      supplierProducts,
    });
    const combinedConf = match.product
      ? Number(Math.min(line.confidence, match.confidence).toFixed(4))
      : Number(Math.min(line.confidence, 0.55).toFixed(4));
    return {
      productId: match.product ? getId(match.product) : null,
      description: String(line.description || match.product?.canonicalName || 'Line item').slice(0, 300),
      quantity: line.quantity,
      unit: safeUnit(line.unit, match.product),
      // Always preserve the document's extracted price (crucial for price-anomaly checks)
      unitPriceMinor: Math.max(0, Math.round(Number(line.unitPriceMinor || 0))),
      discountPercent: Math.min(100, Math.max(0, Number(line.discountPercent || 0))),
      taxPercent: Math.min(100, Math.max(0, Number(line.taxPercent || 0))),
      confidence: combinedConf,
      extractedSku: line.sku || '',
      matchMethod: match.matchMethod,
      matchConfidence: match.product ? match.confidence : 0,
      candidates: Array.isArray(match.candidates) ? match.candidates : [],
    };
  });

  // Merge catalog match metadata into fieldMeta for inline UI badges
  const fieldMeta = { ...(entities?.fieldMeta || {}) };
  if (supplierRes.supplier) {
    fieldMeta.supplierId = {
      confidence: supplierRes.confidence,
      page: entities?.fieldMeta?.supplier_name?.page || entities?.fieldMeta?.supplier_code?.page || 1,
      validationStatus: supplierRes.confidence >= 0.80 ? 'valid' : 'needs_review',
      source: 'catalog_match',
      evidence: `${supplierRes.supplier.name}${supplierRes.supplier.code ? ` (${supplierRes.supplier.code})` : ''}`,
      matchedBy: supplierRes.matchMethod,
    };
  } else if (entities?.supplierName || entities?.supplierCode || entities?.supplierTaxId) {
    fieldMeta.supplierId = {
      confidence: 0,
      page: 1,
      validationStatus: 'missing',
      source: 'catalog_match',
      evidence: entities?.supplierName || entities?.supplierCode || entities?.supplierTaxId || '',
      matchedBy: 'unmatched',
    };
  }

  if (matchedPo) {
    fieldMeta.purchaseOrderId = {
      confidence: 0.96,
      page: entities?.fieldMeta?.po_reference?.page || 1,
      validationStatus: 'valid',
      source: 'catalog_match',
      evidence: matchedPo.orderNumber,
      matchedBy: 'order_number',
    };
  }

  // Surface helpful non-blocking review notices for unmatched supplier or products
  const validationIssues = [...(entities?.validationIssues || [])];
  if (!supplierRes.supplier && (entities?.supplierName || entities?.supplierCode || entities?.supplierTaxId)) {
    const label = entities.supplierName || entities.supplierCode || entities.supplierTaxId;
    validationIssues.push({
      code: 'supplier_unmatched',
      severity: 'warning',
      field: 'supplierId',
      message: `Extracted supplier "${label}" did not match an existing supplier. Please select one manually.`,
    });
  }
  if (poRes.status !== 'none' && poRes.status !== 'matched' && poRes.message) {
    validationIssues.push({
      code: `po_${poRes.status}`,
      severity: documentType === 'delivery_receipt' ? 'warning' : 'info',
      field: 'purchaseOrderId',
      message: poRes.message,
    });
  }
  const unmatchedCount = resolvedLineItems.filter((li) => !li.productId).length;
  if (resolvedLineItems.length > 0 && unmatchedCount > 0) {
    validationIssues.push({
      code: 'products_partially_unmatched',
      severity: 'info',
      field: 'lineItems',
      message: `${unmatchedCount} of ${resolvedLineItems.length} line item(s) could not be auto-linked to your product catalog. Verify or select SKUs manually.`,
    });
  }

  const lowConfidenceMatch = resolvedLineItems.some(
    (li) => li.productId && li.matchConfidence < PRODUCT_REVIEW_THRESHOLD,
  );

  // Payment terms default only if document explicitly extracted it, else matched supplier default
  const paymentTerms = entities?.paymentTerms || supplierRes.supplier?.paymentTerms || '';
  const supplierTaxId = entities?.supplierTaxId || supplierRes.supplier?.taxId || '';

  return {
    supplierId: matchedSupplierId,
    extraction: {
      source: 'ocr_nlp',
      supplierName: entities?.supplierName || supplierRes.supplier?.name || '',
      supplierCode: entities?.supplierCode || supplierRes.supplier?.code || '',
      poReference: entities?.poReference || '',
      warehouseId: matchedWarehouse ? getId(matchedWarehouse) : null,
      purchaseOrderId: matchedPo ? getId(matchedPo) : null,
      invoiceNumber: entities?.documentNumber || '',
      invoiceDate: entities?.documentDate || '',
      dueDate: entities?.dueDate || '',
      promisedDeliveryDate: entities?.promisedDeliveryDate || '',
      validUntil: entities?.validUntil || '',
      leadTimeDays: entities?.leadTimeDays ?? null,
      paymentTerms,
      supplierTaxId,
      currency: resolvedCurrency,
      subtotalMinor: entities?.subtotalMinor ?? null,
      discountMinor: entities?.discountMinor ?? null,
      taxMinor: entities?.taxMinor ?? null,
      totalAmountMinor: entities?.totalAmountMinor ?? null,
      avgConfidence: entities?.avgConfidence ?? null,
      needsReview: Boolean(entities?.needsReview || !supplierRes.supplier || unmatchedCount > 0 || lowConfidenceMatch),
      fieldMeta,
      validationIssues,
      supplierMatch: {
        matched: Boolean(supplierRes.supplier),
        matchedBy: supplierRes.matchMethod,
        confidence: supplierRes.confidence,
        extractedName: entities?.supplierName || '',
        extractedCode: entities?.supplierCode || '',
        candidates: supplierRes.candidates || [],
      },
      poMatch: {
        status: poRes.status,
        poReference: entities?.poReference || '',
        message: poRes.message || '',
      },
      autoFilledAt: now,
      lineItems: resolvedLineItems,
      notes: '',
      reviewedByUserId: null,
      reviewedAt: null,
    },
    stats: {
      supplierMatched: Boolean(supplierRes.supplier),
      supplierMatchedBy: supplierRes.matchMethod,
      lineItemsTotal: resolvedLineItems.length,
      lineItemsMatched: resolvedLineItems.length - unmatchedCount,
      poMatched: Boolean(matchedPo),
    },
  };
}

/**
 * Loads tenant-scoped catalog records from MongoDB and resolves structured NLP entities.
 */
export async function resolveDocumentEntitiesFromCatalog({
  organizationId,
  entities,
  ocrRawText = '',
  documentType = 'invoice',
  defaultCurrency = 'INR',
  models,
}) {
  const [suppliers, products, supplierProducts, purchaseOrders, warehouses] = await Promise.all([
    typeof models.Supplier?.find === 'function'
      ? models.Supplier.find({ organizationId })
          .select('name code taxId paymentTerms defaultCurrency status')
          .lean()
      : Promise.resolve([]),
    typeof models.Product?.find === 'function'
      ? models.Product.find({ organizationId })
          .select('sku canonicalName modelNumber baseUnit standardCostMinor currency status')
          .lean()
      : Promise.resolve([]),
    typeof models.SupplierProduct?.find === 'function'
      ? models.SupplierProduct.find({ organizationId })
          .select('supplierId productId supplierProductName supplierProductCode')
          .lean()
      : Promise.resolve([]),
    typeof models.PurchaseOrder?.find === 'function'
      ? models.PurchaseOrder.find({ organizationId, isArchived: { $ne: true } })
          .select('orderNumber supplierId status')
          .lean()
      : Promise.resolve([]),
    typeof models.Warehouse?.find === 'function'
      ? models.Warehouse.find({ organizationId }).select('name code status').lean()
      : Promise.resolve([]),
  ]);

  return buildAutoFillExtraction({
    entities,
    ocrRawText,
    documentType,
    defaultCurrency,
    suppliers,
    products,
    supplierProducts,
    purchaseOrders,
    warehouses,
  });
}
