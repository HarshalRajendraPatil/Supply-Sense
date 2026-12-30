/**
 * Reusable tenant-scoped Product Matching service (Phase C Chunk 3).
 *
 * Bridges MongoDB (`Product` catalog + cached 384-dim `all-MiniLM-L6-v2` embeddings)
 * with the stateless Python FastAPI matching service. Strictly preserves:
 * - Tenant isolation (`organizationId` filter on every query & bulkWrite).
 * - Graceful degradation (`token_and_attributes_fallback` with embedded model,
 *   unit alias, and numeric spec conflict vetoes whenever Python is offline).
 */

const UNIT_ALIASES = Object.freeze({
  u: 'unit',
  unit: 'unit',
  units: 'unit',
  ea: 'unit',
  each: 'unit',
  pc: 'pcs',
  pcs: 'pcs',
  piece: 'pcs',
  pieces: 'pcs',
  nos: 'pcs',
  no: 'pcs',
  box: 'box',
  boxes: 'box',
  bx: 'box',
  pack: 'pack',
  packs: 'pack',
  pkt: 'pack',
  pk: 'pack',
  kg: 'kg',
  kgs: 'kg',
  g: 'g',
  gm: 'g',
  gms: 'g',
  l: 'litre',
  ltr: 'litre',
  liter: 'litre',
  litre: 'litre',
  liters: 'litre',
  litres: 'litre',
  ml: 'ml',
  m: 'meter',
  mtr: 'meter',
  meter: 'meter',
  metre: 'meter',
  roll: 'roll',
  rolls: 'roll',
  pallet: 'pallet',
  pallets: 'pallet',
  set: 'set',
  sets: 'set',
});

const EMBEDDED_MODEL_RE =
  /\b([A-Z]{2,4}-[A-Z]{2,4}\d{2,5}[A-Z0-9]*|\d{4}-[A-Z0-9]{2,4}|[A-Z]{2,4}-\d{3,4}-[A-Z0-9]{2,4})\b/g;

const NUMERIC_SPEC_PATTERNS = [
  ['voltage', /\b(\d+(?:\.\d+)?)\s*v(?:\s*dc|\s*ac)?\b/gi],
  ['current', /\b(\d+(?:\.\d+)?)\s*a\b/gi],
  ['ip_rating', /\b(ip\d{2})\b/gi],
  ['pipe_size', /\b(\d+\/\d+)\s*(?:"|in|inch)?\b/gi],
  ['ply', /\b(\d+)\s*-?\s*ply\b/gi],
  ['channels', /\b(\d+)\s*-?\s*(?:ch|channel)\b/gi],
  ['thread_m', /\b(m\d{1,2})\b/gi],
  ['dimension_mm', /\b(\d+(?:\.\d+)?)\s*mm\b/gi],
];

const PACK_TAG_RE =
  /[\[(]\s*(?:pk|pack|box|bx|case|cs|bag|set|roll|carton|ctn)\s*(?:\/|of|\s)?\s*(\d+(?:\.\d+)?)\s*[\])]/i;

const NOISE_TOKENS = new Set(['the', 'and', 'for', 'with', 'bulk', 'std', 'standard', 'item', 'supply']);

function normCode(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function normUnit(value) {
  const cleaned = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  return UNIT_ALIASES[cleaned] || cleaned;
}

function normBrand(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function expandShorthand(text) {
  return String(text || '')
    .replace(PACK_TAG_RE, ' ')
    .replace(/\bblk\b/gi, 'black')
    .replace(/\bss\s*304\b/gi, 'SS304 stainless steel')
    .replace(/\bss\s*316\b/gi, 'SS316 stainless steel')
    .replace(/(?<=\d)\s*ch\b|\bch\b/gi, ' channel')
    .replace(/\bhd\b/gi, 'heavy duty')
    .replace(/\bltr\b|\bliter\b/gi, 'litre')
    .replace(/\bpcs?\b|\bpieces?\b|\bnos\b/gi, 'pcs')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeSemantic(text) {
  return new Set(
    expandShorthand(text)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2 && !NOISE_TOKENS.has(t)),
  );
}

function extractModels(text, explicitModel = '') {
  const out = [];
  const seen = new Set();
  if (explicitModel && normCode(explicitModel)) {
    seen.add(normCode(explicitModel));
    out.push(String(explicitModel).trim().toUpperCase());
  }
  const upper = String(text || '').toUpperCase();
  for (const m of upper.matchAll(EMBEDDED_MODEL_RE)) {
    const key = normCode(m[1]);
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(m[1]);
    }
  }
  return out;
}

function extractNumericSpecs(text) {
  const specs = {};
  const src = String(text || '');
  for (const [name, rx] of NUMERIC_SPEC_PATTERNS) {
    const vals = new Set();
    for (const m of src.matchAll(rx)) {
      if (m[1]) vals.add(m[1].toLowerCase());
    }
    if (vals.size > 0) specs[name] = vals;
  }
  return specs;
}

function extractPackQty(text) {
  const match = String(text || '').match(PACK_TAG_RE);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function formatSpecsForMatching(specifications) {
  if (!specifications || typeof specifications !== 'object') return '';
  return Object.entries(specifications)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, 12)
    .map(([k, v]) => `${k}: ${v}`)
    .join(' ');
}

/**
 * Builds canonical text matching Python's `build_product_text()` for embedding generation.
 */
export function buildCanonicalProductText(product) {
  const specs = formatSpecsForMatching(product?.specifications);
  return expandShorthand(
    [
      product?.canonicalName || '',
      product?.brand ? `Brand ${product.brand}` : '',
      product?.modelNumber ? `Model ${product.modelNumber}` : '',
      product?.sku ? `SKU ${product.sku}` : '',
      product?.category || '',
      product?.description || '',
      specs,
      product?.baseUnit ? `Unit ${product.baseUnit}` : '',
    ]
      .filter((s) => String(s).trim().length > 0)
      .join(' | '),
  );
}

/**
 * Evaluates structured matches and hard attribute conflicts (model, unit, numeric specs
 * including structured `product.specifications`) between a query line and a catalog product.
 * Reused by deterministic fallback matching AND learned-feedback safety checks.
 */
export function evaluateProductAttributes(query, prod) {
  const qSku = normCode(query?.sku);
  const pSku = normCode(prod?.sku);
  const skuMatch = Boolean(qSku && pSku && qSku === pSku);

  const qExpModel = normCode(query?.modelNumber);
  const qModels = extractModels(query?.description, query?.modelNumber);
  const qModelNorms = new Set(qModels.map(normCode));

  const pExpModel = normCode(prod?.modelNumber);
  const pModels = extractModels(
    `${prod?.canonicalName || ''} ${prod?.modelNumber || ''} ${prod?.sku || ''}`,
    prod?.modelNumber,
  );
  const pModelNorms = new Set(pModels.map(normCode));

  let modelMatch = false;
  let modelConflict = false;
  if (qExpModel && pExpModel) {
    modelMatch = qExpModel === pExpModel;
    modelConflict = !modelMatch;
  } else if (qExpModel && pModelNorms.size > 0) {
    modelMatch = pModelNorms.has(qExpModel) || skuMatch;
    modelConflict = !modelMatch;
  } else if (qModelNorms.size > 0 && pExpModel) {
    const nonSku = [...qModelNorms].filter((m) => m !== pSku);
    modelMatch = qModelNorms.has(pExpModel);
    modelConflict = !modelMatch && nonSku.length > 0;
  }

  const qBrand = normBrand(query?.brand);
  const pBrand = normBrand(prod?.brand);
  const brandMatch = Boolean(qBrand && pBrand && qBrand === pBrand);
  const brandConflict = Boolean(qBrand && pBrand && qBrand !== pBrand && !modelMatch);

  const qUnit = normUnit(query?.baseUnit);
  const pUnit = normUnit(prod?.baseUnit);
  const unitMatch = Boolean(qUnit && pUnit && qUnit === pUnit);
  const unitConflict = Boolean(qUnit && pUnit && qUnit !== pUnit);

  const pSpecMapText = formatSpecsForMatching(prod?.specifications).replace(/:/g, ' ');
  const qSpecs = extractNumericSpecs(`${query?.description || ''} ${query?.modelNumber || ''}`);
  const pSpecs = extractNumericSpecs(
    `${prod?.canonicalName || ''} ${prod?.description || ''} ${prod?.modelNumber || ''} ${pSpecMapText}`,
  );
  const specMatches = [];
  const numericSpecConflicts = [];
  for (const [k, qVals] of Object.entries(qSpecs)) {
    const pVals = pSpecs[k];
    if (!pVals) continue;
    const shared = [...qVals].find((v) => pVals.has(v));
    if (shared) specMatches.push(`${k}:${shared}`);
    else numericSpecConflicts.push(`${k}:${[...qVals][0]}≠${[...pVals][0]}`);
  }

  const hasConflict = Boolean(modelConflict || unitConflict || numericSpecConflicts.length > 0);
  let attributeMatchStatus = 'unknown';
  if (hasConflict) attributeMatchStatus = 'conflict';
  else if (skuMatch || (modelMatch && (brandMatch || unitMatch || !qBrand))) attributeMatchStatus = 'matched';
  else if (brandMatch || unitMatch || specMatches.length > 0) attributeMatchStatus = 'partial';

  let attrScore = 0;
  if (skuMatch) attrScore += 0.35;
  if (modelMatch) attrScore += 0.28;
  if (brandMatch) attrScore += 0.08;
  if (unitMatch) attrScore += 0.06;
  if (specMatches.length) attrScore += Math.min(0.1, 0.04 * specMatches.length);
  if (modelConflict) attrScore -= 0.45;
  if (unitConflict) attrScore -= 0.4;
  if (numericSpecConflicts.length) attrScore -= Math.min(0.35, 0.2 * numericSpecConflicts.length);
  if (brandConflict) attrScore -= 0.12;
  attrScore = Math.max(-1, Math.min(1, attrScore));

  return {
    skuMatch,
    modelMatch,
    modelConflict,
    brandMatch,
    brandConflict,
    unitMatch,
    unitConflict,
    specMatches,
    numericSpecConflicts,
    hasConflict,
    attributeMatchStatus,
    attrScore,
    qModels,
  };
}

/**
 * Deterministic fallback scorer mirroring Python's conflict vetoes when AI is offline.
 */
export function matchQueriesDeterministicFallback({
  queries = [],
  catalog = [],
  topK = 5,
  minScore = 0,
}) {
  const results = queries.map((query) => {
    const qText = expandShorthand(
      [query.description, query.brand, query.modelNumber, query.sku].filter(Boolean).join(' '),
    );
    const qToks = tokenizeSemantic(qText);
    const packQty = query.packQuantity ?? extractPackQty(query.description);

    const candidates = [];
    for (const prod of catalog) {
      const pText = buildCanonicalProductText(prod);
      const pToks = tokenizeSemantic(pText);
      let inter = 0;
      for (const tok of qToks) {
        if (pToks.has(tok)) inter += 1;
      }
      const union = qToks.size + pToks.size - inter;
      const jaccard = union > 0 ? inter / union : 0;
      const containment = qToks.size > 0 && pToks.size > 0 ? inter / Math.min(qToks.size, pToks.size) : 0;
      const tokenSimilarity = Number(Math.min(1, 0.55 * jaccard + 0.45 * containment).toFixed(4));

      const {
        skuMatch,
        modelMatch,
        modelConflict,
        brandMatch,
        brandConflict,
        unitMatch,
        unitConflict,
        specMatches,
        numericSpecConflicts,
        hasConflict,
        attributeMatchStatus,
        attrScore,
        qModels,
      } = evaluateProductAttributes(query, prod);

      let composite = Math.max(0, Math.min(1, tokenSimilarity * 0.85 + attrScore));
      if (hasConflict) composite = Math.min(composite, 0.44);
      composite = Number(composite.toFixed(4));

      let matchClassification = 'no_match';
      if (hasConflict) {
        matchClassification = composite >= 0.3 ? 'uncertain' : 'no_match';
      } else if (skuMatch) {
        matchClassification = 'high_confidence';
      } else if (composite >= 0.78) {
        matchClassification = 'high_confidence';
      } else if (composite >= 0.52) {
        matchClassification = 'possible_match';
      } else if (composite >= 0.34) {
        matchClassification = 'uncertain';
      }

      if (tokenSimilarity === 0 && !skuMatch && !modelMatch) continue;
      if (composite < minScore && !skuMatch && !hasConflict) continue;

      const reasons = [`Token ${Math.round(tokenSimilarity * 100)}%`];
      if (skuMatch) reasons.push('exact SKU match');
      if (modelMatch) reasons.push('model match');
      if (brandMatch) reasons.push('brand match');
      if (unitMatch) reasons.push('unit match');
      if (packQty) reasons.push(`pack qty ${packQty} detected`);
      if (hasConflict) {
        const c = [];
        if (modelConflict) c.push('model conflict');
        if (unitConflict) c.push('unit conflict');
        if (numericSpecConflicts.length) c.push(`spec mismatch (${numericSpecConflicts.slice(0, 2).join(', ')})`);
        reasons.push(`CONFLICT: ${c.join(', ')}`);
      }

      candidates.push({
        productId: String(prod.id),
        sku: prod.sku || '',
        canonicalName: prod.canonicalName || '',
        semanticSimilarity: null,
        tokenSimilarity,
        attributeScore: Number(attrScore.toFixed(4)),
        compositeScore: composite,
        attributeMatchStatus,
        attributeEvidence: {
          skuMatch,
          skuConflict: false,
          modelMatch,
          modelConflict,
          brandMatch,
          brandConflict,
          unitMatch,
          unitConflict,
          specMatches,
          specConflicts: numericSpecConflicts,
          numericSpecConflicts,
          extractedModels: qModels.slice(0, 5),
          packQuantityDetected: packQty,
        },
        matchClassification,
        reasoning: reasons.join(' · '),
      });
    }

    candidates.sort((a, b) => {
      if (a.matchClassification === 'high_confidence' && b.matchClassification !== 'high_confidence') return -1;
      if (b.matchClassification === 'high_confidence' && a.matchClassification !== 'high_confidence') return 1;
      if (a.attributeMatchStatus !== 'conflict' && b.attributeMatchStatus === 'conflict') return -1;
      if (b.attributeMatchStatus !== 'conflict' && a.attributeMatchStatus === 'conflict') return 1;
      return b.compositeScore - a.compositeScore;
    });

    return {
      queryId: query.queryId ?? null,
      sourceDescription: query.description,
      candidates: candidates.slice(0, topK),
    };
  });

  return {
    matchingEngine: 'token_and_attributes_fallback',
    modelName: 'fallback_deterministic',
    embeddingDim: 0,
    results,
    missingEmbeddings: [],
    processingMs: 0,
  };
}

/** Persist newly computed embeddings back to MongoDB strictly within `organizationId`. */
async function persistEmbeddings({ Product, organizationId, updates, modelName, logger }) {
  if (!updates?.length || typeof Product?.bulkWrite !== 'function') return;
  const now = new Date();
  const ops = updates.map((u) => ({
    updateOne: {
      filter: { _id: u.productId, organizationId },
      update: {
        $set: {
          embedding: u.embedding,
          embeddingModel: modelName,
          embeddingUpdatedAt: now,
        },
      },
    },
  }));
  try {
    await Product.bulkWrite(ops, { ordered: false });
  } catch (err) {
    logger?.warn({ organizationId: String(organizationId), message: err?.message }, 'Failed to cache product embeddings');
  }
}

/** Non-blocking embedding sync when a single canonical product is created or updated. */
export async function syncProductEmbedding({ Product, aiClient, product, correlationId = '', logger = null }) {
  if (!aiClient || typeof aiClient.isMatchingEnabled !== 'function' || !aiClient.isMatchingEnabled()) {
    return { synced: false, reason: 'ai_matching_disabled' };
  }
  const prodId = product?._id || product?.id;
  if (!prodId || !product?.organizationId) return { synced: false, reason: 'invalid_product' };
  try {
    const text = buildCanonicalProductText(product);
    const res = await aiClient.embedTexts({ texts: [text], correlationId });
    const vec = res.embeddings?.[0];
    if (!vec?.length) return { synced: false, reason: 'empty_embedding' };
    await Product.updateOne(
      { _id: prodId, organizationId: product.organizationId },
      {
        $set: {
          embedding: vec,
          embeddingModel: res.modelName,
          embeddingUpdatedAt: new Date(),
        },
      },
    );
    return { synced: true, modelName: res.modelName, embeddingDim: res.embeddingDim };
  } catch (err) {
    logger?.warn({ productId: String(prodId), message: err?.message }, 'Single product embedding sync skipped');
    return { synced: false, reason: err?.code || 'embed_failed' };
  }
}

/** Returns embedding coverage stats strictly within one organization. */
export async function getOrgEmbeddingStats({ Product, organizationId }) {
  if (typeof Product?.countDocuments !== 'function') {
    return { totalActive: 0, embeddedCount: 0, missingCount: 0, coveragePercent: 0, modelName: null };
  }
  const [totalActive, embeddedCount, sample] = await Promise.all([
    Product.countDocuments({ organizationId, status: 'active' }),
    Product.countDocuments({ organizationId, status: 'active', 'embedding.0': { $exists: true } }),
    Product.findOne({ organizationId, status: 'active', embeddingModel: { $ne: null } })
      .select('embeddingModel')
      .lean(),
  ]);
  const missingCount = Math.max(0, totalActive - embeddedCount);
  return {
    totalActive,
    embeddedCount,
    missingCount,
    coveragePercent: totalActive > 0 ? Math.round((embeddedCount / totalActive) * 100) : 0,
    modelName: sample?.embeddingModel || null,
  };
}

/** Backfills missing (or all, when `force=true`) product embeddings for one organization. */
export async function backfillOrgEmbeddings({
  Product,
  aiClient,
  organizationId,
  batchSize = 64,
  force = false,
  onProgress = null,
  correlationId = '',
  logger = null,
}) {
  if (!aiClient || typeof aiClient.isMatchingEnabled !== 'function' || !aiClient.isMatchingEnabled()) {
    return {
      totalActive: 0,
      embedded: 0,
      skipped: 0,
      failed: 0,
      modelName: null,
      embeddingDim: 0,
      engine: 'ai_matching_disabled',
    };
  }

  const products = await Product.find({ organizationId, status: 'active' })
    .select('sku canonicalName brand modelNumber category description baseUnit specifications +embedding embeddingModel')
    .lean();

  const targets = force
    ? products
    : products.filter((p) => !Array.isArray(p.embedding) || p.embedding.length === 0);

  const skipped = products.length - targets.length;
  let embedded = 0;
  let failed = 0;
  let modelName = null;
  let embeddingDim = 0;

  for (let i = 0; i < targets.length; i += batchSize) {
    const chunk = targets.slice(i, i + batchSize);
    const texts = chunk.map(buildCanonicalProductText);
    try {
      const res = await aiClient.embedTexts({ texts, correlationId });
      modelName = res.modelName;
      embeddingDim = res.embeddingDim;
      const updates = [];
      for (let j = 0; j < chunk.length; j += 1) {
        if (Array.isArray(res.embeddings[j]) && res.embeddings[j].length > 0) {
          updates.push({ productId: chunk[j]._id, embedding: res.embeddings[j] });
        } else {
          failed += 1;
        }
      }
      await persistEmbeddings({ Product, organizationId, updates, modelName, logger });
      embedded += updates.length;
    } catch (err) {
      failed += chunk.length;
      logger?.warn(
        { organizationId: String(organizationId), offset: i, message: err?.message },
        'Embedding backfill batch failed',
      );
    }
    if (typeof onProgress === 'function' && targets.length > 0) {
      const pct = Math.min(95, Math.round(20 + ((i + chunk.length) / targets.length) * 75));
      await onProgress(pct, `Embedded ${embedded}/${targets.length} active SKUs...`);
    }
  }

  return {
    totalActive: products.length,
    embedded,
    skipped,
    failed,
    modelName,
    embeddingDim,
    engine: failed === 0 ? 'all-MiniLM-L6-v2' : 'partial',
  };
}

/**
 * Runs tenant-scoped hybrid semantic (`all-MiniLM-L6-v2`) + attribute matching with
 * automatic MongoDB embedding cache backfill and deterministic conflict-safe fallback.
 */
export async function matchQueriesHybrid({
  Product,
  aiClient = null,
  organizationId,
  queries = [],
  catalogPreloaded = null,
  topK = 5,
  minScore = 0,
  reranker = null,
  persistMissingEmbeddings = true,
  correlationId = '',
  logger = null,
}) {
  if (!queries.length) {
    return {
      matchingEngine: 'hybrid_minilm_v2_and_attributes',
      modelName: 'none',
      embeddingDim: 0,
      results: [],
      missingEmbeddings: [],
      processingMs: 0,
    };
  }

  const rawProducts =
    catalogPreloaded ||
    (await Product.find({ organizationId, status: 'active' })
      .select('sku canonicalName brand modelNumber category description baseUnit specifications +embedding')
      .lean());

  const catalog = rawProducts
    .filter((p) => p.status !== 'archived')
    .map((p) => ({
      id: String(p._id || p.id),
      sku: p.sku || '',
      canonicalName: p.canonicalName || '',
      brand: p.brand || '',
      modelNumber: p.modelNumber || '',
      category: p.category || '',
      description: p.description || '',
      baseUnit: p.baseUnit || '',
      specifications: p.specifications && typeof p.specifications === 'object' ? p.specifications : {},
      embedding: Array.isArray(p.embedding) && p.embedding.length > 0 ? p.embedding : null,
    }));

  if (catalog.length === 0) {
    return {
      matchingEngine: aiClient?.isMatchingEnabled?.()
        ? 'hybrid_minilm_v2_and_attributes'
        : 'token_and_attributes_fallback',
      modelName: 'empty_catalog',
      embeddingDim: 0,
      results: queries.map((q) => ({ queryId: q.queryId ?? null, sourceDescription: q.description, candidates: [] })),
      missingEmbeddings: [],
      processingMs: 0,
    };
  }

  if (aiClient && typeof aiClient.isMatchingEnabled === 'function' && aiClient.isMatchingEnabled()) {
    try {
      const response = await aiClient.matchProducts({
        queries,
        catalog,
        topK,
        includeMissingEmbeddings: persistMissingEmbeddings,
        minScore,
        reranker,
        correlationId,
      });

      if (persistMissingEmbeddings && response.missingEmbeddings?.length > 0) {
        // Persist newly computed vectors asynchronously without stalling user latency
        persistEmbeddings({
          Product,
          organizationId,
          updates: response.missingEmbeddings,
          modelName: response.modelName,
          logger,
        }).catch(() => {});
      }
      return response;
    } catch (err) {
      logger?.warn(
        { organizationId: String(organizationId), errorCode: err?.code, message: err?.message },
        'Python product matching unavailable; falling back to deterministic conflict-safe matcher',
      );
    }
  }

  return matchQueriesDeterministicFallback({ queries, catalog, topK, minScore });
}
