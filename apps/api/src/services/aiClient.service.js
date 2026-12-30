/**
 * Private HTTP client for SupplySense Python FastAPI AI services (Phase C).
 *
 * Security & resilience invariants:
 * - Private internal URL only (never exposed to browser clients).
 * - Sends `X-Service-Token` and `X-Correlation-Id`; never logs token values.
 * - Retries transient network/5xx failures once with short backoff; never retries 4xx or schema errors.
 * - Opens a 30s circuit breaker after 3 consecutive transient/5xx failures.
 * - Validates every Python response against the shared Zod contract in `@supplysense/contracts`.
 */
import {
  documentEntityExtractionSchema,
  documentOcrAndExtractResponseSchema,
  documentOcrResultSchema,
  productMatchBatchResponseSchema,
  productMatchEmbedResponseSchema,
  productMatchTrainResponseSchema,
} from '@supplysense/contracts';

const DEFAULT_TIMEOUT_MS = 60_000;
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 30_000;
const RETRYABLE_STATUSES = new Set([502, 503, 504]);

function mapBbox(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    x0: raw.x0,
    y0: raw.y0,
    x1: raw.x1,
    y1: raw.y1,
    normX0: raw.norm_x0,
    normY0: raw.norm_y0,
    normX1: raw.norm_x1,
    normY1: raw.norm_y1,
  };
}

function mapTable(raw) {
  return {
    tableId: raw.table_id,
    page: raw.page,
    sheetName: raw.sheet_name ?? null,
    headers: Array.isArray(raw.headers) ? raw.headers : [],
    rows: Array.isArray(raw.rows) ? raw.rows : [],
    bbox: mapBbox(raw.bbox),
    confidence: raw.confidence,
    extractionMethod: raw.extraction_method,
  };
}

function mapKeyValuePair(raw) {
  return {
    key: raw.key,
    value: raw.value,
    page: raw.page,
    regionType: raw.region_type || 'metadata',
    bbox: mapBbox(raw.bbox),
    confidence: raw.confidence,
  };
}

function mapPage(raw) {
  return {
    page: raw.page,
    width: raw.width,
    height: raw.height,
    method: raw.method,
    engineUsed: raw.engine_used,
    skewAngleDeg: raw.skew_angle_deg ?? 0,
    preprocessingApplied: Array.isArray(raw.preprocessing_applied) ? raw.preprocessing_applied : [],
    imageCoverageRatio: raw.image_coverage_ratio ?? 0,
    rawText: raw.raw_text ?? '',
    avgConfidence: raw.avg_confidence,
    needsReview: Boolean(raw.needs_review),
    // Deliberately omit raw word-level `tokens` array to keep persisted records compact
    lines: Array.isArray(raw.lines)
      ? raw.lines.map((line) => ({
          lineIndex: line.line_index,
          page: line.page,
          text: line.text ?? '',
          bbox: mapBbox(line.bbox),
          confidence: line.confidence,
          avgFontSize: line.avg_font_size ?? null,
          regionType: line.region_type || 'unknown',
        }))
      : [],
    regions: Array.isArray(raw.regions)
      ? raw.regions.map((region) => ({
          regionId: region.region_id,
          regionType: region.region_type,
          page: region.page,
          bbox: mapBbox(region.bbox),
          lineIndices: Array.isArray(region.line_indices) ? region.line_indices : [],
          text: region.text ?? '',
          confidence: region.confidence,
        }))
      : [],
    tables: Array.isArray(raw.tables) ? raw.tables.map(mapTable) : [],
    keyValuePairs: Array.isArray(raw.key_value_pairs) ? raw.key_value_pairs.map(mapKeyValuePair) : [],
    processingMs: raw.processing_ms ?? 0,
  };
}

/**
 * Explicit snake_case -> camelCase mapper for Python `DocumentOcrResult`.
 * Explicit mapping keeps dynamic dictionary keys (like `engine_summary` names) intact.
 */
export function normalizeOcrResponse(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  return {
    schemaVersion: raw.schema_version || '1.0.0',
    fileName: raw.file_name,
    mimeType: raw.mime_type,
    fileSizeBytes: raw.file_size_bytes,
    fileSha256: raw.file_sha256,
    pageCount: raw.page_count,
    engineSummary: raw.engine_summary && typeof raw.engine_summary === 'object' ? { ...raw.engine_summary } : {},
    rawText: raw.raw_text ?? '',
    avgConfidence: raw.avg_confidence,
    needsReview: Boolean(raw.needs_review),
    reviewReasons: Array.isArray(raw.review_reasons) ? raw.review_reasons : [],
    untrustedContent: raw.untrusted_content !== false,
    securityFlags: Array.isArray(raw.security_flags)
      ? raw.security_flags.map((flag) => ({
          code: flag.code,
          severity: flag.severity,
          page: flag.page ?? null,
          message: flag.message,
          excerpt: flag.excerpt ?? '',
        }))
      : [],
    pages: Array.isArray(raw.pages) ? raw.pages.map(mapPage) : [],
    tables: Array.isArray(raw.tables) ? raw.tables.map(mapTable) : [],
    keyValuePairs: Array.isArray(raw.key_value_pairs) ? raw.key_value_pairs.map(mapKeyValuePair) : [],
    totalProcessingMs: raw.total_processing_ms ?? 0,
  };
}

/** Explicit snake_case -> camelCase mapper for Python `DocumentEntityExtraction`. */
export function normalizeEntityExtractionResponse(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const fieldMeta = {};
  if (raw.field_meta && typeof raw.field_meta === 'object') {
    for (const [k, v] of Object.entries(raw.field_meta)) {
      if (!v || typeof v !== 'object') continue;
      fieldMeta[k] = {
        confidence: v.confidence,
        page: v.page ?? null,
        validationStatus: v.validation_status || 'valid',
        source: v.source || 'kv_pair',
        evidence: v.evidence ?? '',
        matchedBy: v.matched_by ?? null,
      };
    }
  }
  return {
    schemaVersion: raw.schema_version || '1.0.0',
    documentType: raw.document_type || 'invoice',
    supplierName: raw.supplier_name ?? '',
    supplierCode: raw.supplier_code ?? '',
    supplierTaxId: raw.supplier_tax_id ?? '',
    buyerTaxId: raw.buyer_tax_id ?? '',
    warehouseName: raw.warehouse_name ?? '',
    documentNumber: raw.document_number ?? '',
    documentDate: raw.document_date ?? '',
    dueDate: raw.due_date ?? '',
    promisedDeliveryDate: raw.promised_delivery_date ?? '',
    validUntil: raw.valid_until ?? '',
    leadTimeDays: raw.lead_time_days ?? null,
    poReference: raw.po_reference ?? '',
    paymentTerms: raw.payment_terms ?? '',
    currency: raw.currency ?? '',
    subtotalMinor: raw.subtotal_minor ?? null,
    discountMinor: raw.discount_minor ?? null,
    taxMinor: raw.tax_minor ?? null,
    totalAmountMinor: raw.total_amount_minor ?? null,
    lineItems: Array.isArray(raw.line_items)
      ? raw.line_items.map((item) => ({
          sku: item.sku ?? '',
          description: item.description ?? '',
          quantity: item.quantity,
          unit: item.unit || 'unit',
          unitPriceMinor: item.unit_price_minor ?? 0,
          discountPercent: item.discount_percent ?? 0,
          taxPercent: item.tax_percent ?? 0,
          lineTotalMinor: item.line_total_minor ?? null,
          confidence: item.confidence,
          page: item.page ?? 1,
          rawRow: item.raw_row ?? '',
        }))
      : [],
    fieldMeta,
    validationIssues: Array.isArray(raw.validation_issues)
      ? raw.validation_issues.map((issue) => ({
          code: issue.code,
          severity: issue.severity || 'warning',
          field: issue.field ?? '',
          message: issue.message ?? '',
        }))
      : [],
    avgConfidence: raw.avg_confidence ?? 0,
    needsReview: Boolean(raw.needs_review),
    untrustedContent: raw.untrusted_content !== false,
    processingMs: raw.processing_ms ?? 0,
  };
}

/** Converts compact camelCase `Document.ocr` back to Python snake_case JSON for re-extraction. */
export function serializeOcrForPython(ocr) {
  const mapBboxOut = (b) =>
    b
      ? {
          x0: b.x0,
          y0: b.y0,
          x1: b.x1,
          y1: b.y1,
          norm_x0: b.normX0,
          norm_y0: b.normY0,
          norm_x1: b.normX1,
          norm_y1: b.normY1,
        }
      : null;

  return {
    schema_version: ocr.schemaVersion || '1.0.0',
    file_name: ocr.fileName || 'document.bin',
    mime_type: ocr.mimeType || 'application/pdf',
    file_size_bytes: Math.max(1, Number(ocr.fileSizeBytes || 1)),
    file_sha256: ocr.fileSha256 && ocr.fileSha256.length === 64 ? ocr.fileSha256 : '0'.repeat(64),
    page_count: Math.max(1, Number(ocr.pageCount || ocr.pages?.length || 1)),
    engine_summary: ocr.engineSummary || {},
    raw_text: ocr.rawText || '',
    avg_confidence: Number(ocr.avgConfidence ?? 0),
    needs_review: Boolean(ocr.needsReview),
    review_reasons: Array.isArray(ocr.reviewReasons) ? ocr.reviewReasons : [],
    untrusted_content: ocr.untrustedContent !== false,
    security_flags: (ocr.securityFlags || []).map((f) => ({
      code: f.code,
      severity: f.severity,
      page: f.page ?? null,
      message: f.message,
      excerpt: f.excerpt || '',
    })),
    pages: (ocr.pages || []).map((p) => ({
      page: p.page,
      width: Math.max(1, Number(p.width || 1)),
      height: Math.max(1, Number(p.height || 1)),
      method: p.method,
      engine_used: p.engineUsed || '',
      skew_angle_deg: Number(p.skewAngleDeg || 0),
      preprocessing_applied: p.preprocessingApplied || [],
      image_coverage_ratio: Number(p.imageCoverageRatio || 0),
      raw_text: p.rawText || '',
      avg_confidence: Number(p.avgConfidence ?? 0),
      needs_review: Boolean(p.needsReview),
      lines: (p.lines || []).map((l) => ({
        line_index: l.lineIndex,
        page: l.page,
        text: l.text || '',
        bbox: mapBboxOut(l.bbox),
        confidence: Number(l.confidence ?? 0),
        avg_font_size: l.avgFontSize ?? null,
        region_type: l.regionType || 'unknown',
        tokens: [],
      })),
      regions: (p.regions || []).map((r) => ({
        region_id: r.regionId,
        region_type: r.regionType,
        page: r.page,
        bbox: mapBboxOut(r.bbox),
        line_indices: r.lineIndices || [],
        text: r.text || '',
        confidence: Number(r.confidence ?? 0),
      })),
      tables: [],
      key_value_pairs: [],
      processing_ms: Number(p.processingMs || 0),
    })),
    tables: (ocr.tables || []).map((t) => ({
      table_id: t.tableId,
      page: t.page,
      sheet_name: t.sheetName ?? null,
      headers: t.headers || [],
      rows: t.rows || [],
      cells: [],
      bbox: mapBboxOut(t.bbox),
      confidence: Number(t.confidence ?? 0),
      extraction_method: t.extractionMethod || 'geometry_column_clustering',
    })),
    key_value_pairs: (ocr.keyValuePairs || []).map((kv) => ({
      key: kv.key,
      value: kv.value,
      page: kv.page,
      region_type: kv.regionType || 'metadata',
      bbox: mapBboxOut(kv.bbox),
      confidence: Number(kv.confidence ?? 0),
    })),
    total_processing_ms: Number(ocr.totalProcessingMs || 0),
  };
}

/** Strips redundant page-level copies of tables/KV pairs when saving compactly onto `Document.ocr`. */
export function compactOcrForStorage(validatedOcr, processedAt = new Date()) {
  const hasSecurityWarnings = validatedOcr.securityFlags.some((f) => f.severity === 'warning');
  return {
    status: validatedOcr.needsReview || hasSecurityWarnings ? 'needs_review' : 'completed',
    schemaVersion: validatedOcr.schemaVersion,
    engineSummary: validatedOcr.engineSummary,
    pageCount: validatedOcr.pageCount,
    avgConfidence: validatedOcr.avgConfidence,
    needsReview: validatedOcr.needsReview,
    reviewReasons: validatedOcr.reviewReasons,
    untrustedContent: validatedOcr.untrustedContent,
    securityFlags: validatedOcr.securityFlags,
    rawText: validatedOcr.rawText,
    pages: validatedOcr.pages.map((p) => ({
      page: p.page,
      width: p.width,
      height: p.height,
      method: p.method,
      engineUsed: p.engineUsed,
      skewAngleDeg: p.skewAngleDeg,
      preprocessingApplied: p.preprocessingApplied,
      imageCoverageRatio: p.imageCoverageRatio,
      rawText: p.rawText,
      avgConfidence: p.avgConfidence,
      needsReview: p.needsReview,
      lines: p.lines,
      regions: p.regions,
      processingMs: p.processingMs,
    })),
    tables: validatedOcr.tables,
    keyValuePairs: validatedOcr.keyValuePairs,
    totalProcessingMs: validatedOcr.totalProcessingMs,
    processedAt,
    errorCode: null,
    errorMessage: null,
  };
}

function makeAiError(message, code, { status = null, retryable = false, cause = undefined } = {}) {
  const err = new Error(message, cause ? { cause } : undefined);
  err.code = code;
  err.status = status;
  err.retryable = retryable;
  return err;
}

export function createAiClient({
  baseUrl = '',
  serviceToken = '',
  enabled = true,
  matchingEnabled = enabled,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  matchingTimeoutMs = 30_000,
  fetchImpl = globalThis.fetch,
  logger = null,
  nowFn = () => Date.now(),
  failureThreshold = CIRCUIT_FAILURE_THRESHOLD,
  cooldownMs = CIRCUIT_COOLDOWN_MS,
} = {}) {
  const normalizedBaseUrl = String(baseUrl || '').trim().replace(/\/+$/, '');
  const isConfigured = Boolean(enabled && normalizedBaseUrl);
  const isMatchingConfigured = Boolean(matchingEnabled && normalizedBaseUrl);

  let consecutiveFailures = 0;
  let circuitOpenedAt = null;

  function isCircuitOpen() {
    if (circuitOpenedAt === null) return false;
    if (nowFn() - circuitOpenedAt >= cooldownMs) {
      // Allow a single half-open probe
      return false;
    }
    return true;
  }

  function recordSuccess() {
    consecutiveFailures = 0;
    circuitOpenedAt = null;
  }

  function recordTransientFailure() {
    consecutiveFailures += 1;
    if (consecutiveFailures >= failureThreshold) {
      circuitOpenedAt = nowFn();
      logger?.warn(
        { consecutiveFailures, cooldownMs },
        'AI OCR client circuit breaker opened',
      );
    }
  }

  function isEnabled() {
    return isConfigured;
  }

  function isMatchingEnabled() {
    return isMatchingConfigured;
  }

  function getStatus() {
    return {
      configured: isConfigured,
      matchingConfigured: isMatchingConfigured,
      baseUrl: normalizedBaseUrl || null,
      circuitOpen: isCircuitOpen(),
      consecutiveFailures,
    };
  }

  async function fetchWithTimeout(url, options, attemptTimeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), attemptTimeoutMs);
    timer.unref?.();
    try {
      return await fetchImpl(url, { ...options, signal: controller.signal });
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw makeAiError(`AI service timed out after ${attemptTimeoutMs}ms`, 'AI_TIMEOUT', {
          retryable: true,
          cause: err,
        });
      }
      throw makeAiError(
        `AI service request failed: ${err?.message || 'network error'}`,
        'AI_UNAVAILABLE',
        { retryable: true, cause: err },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async function checkHealth() {
    if (!isConfigured) {
      return { ready: false, reason: 'not_configured' };
    }
    try {
      const res = await fetchWithTimeout(`${normalizedBaseUrl}/ready`, { method: 'GET' }, 5000);
      if (!res.ok) return { ready: false, status: res.status };
      const body = await res.json().catch(() => ({}));
      return { ready: true, ...body };
    } catch (err) {
      return { ready: false, reason: err?.code || 'AI_UNAVAILABLE' };
    }
  }

  async function extractDocumentOcr({ buffer, fileName, mimeType, correlationId = '' }) {
    if (!isConfigured) {
      throw makeAiError('AI OCR service is not configured', 'AI_NOT_CONFIGURED', {
        retryable: false,
      });
    }
    if (isCircuitOpen()) {
      throw makeAiError('AI OCR circuit breaker is open', 'AI_CIRCUIT_OPEN', {
        retryable: true,
      });
    }

    const endpoint = `${normalizedBaseUrl}/api/v1/document-ai/ocr`;
    const headers = {};
    if (serviceToken) headers['X-Service-Token'] = serviceToken;
    if (correlationId) headers['X-Correlation-Id'] = correlationId;

    const maxAttempts = 2; // initial attempt + 1 retry on transient network / 502 / 503 / 504
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const form = new FormData();
      const blob = new Blob([buffer], { type: mimeType || 'application/octet-stream' });
      form.append('file', blob, fileName || 'document');
      if (correlationId) form.append('correlation_id', correlationId);

      try {
        const res = await fetchWithTimeout(
          endpoint,
          { method: 'POST', headers, body: form },
          timeoutMs,
        );

        if (!res.ok) {
          const payload = await res.json().catch(() => null);
          const safeDetail =
            payload?.detail || payload?.error?.message || `HTTP ${res.status}`;
          if (RETRYABLE_STATUSES.has(res.status)) {
            recordTransientFailure();
            lastError = makeAiError(
              `AI OCR service returned ${res.status}: ${safeDetail}`,
              'AI_UNAVAILABLE',
              { status: res.status, retryable: true },
            );
            if (attempt < maxAttempts) {
              await new Promise((r) => setTimeout(r, 350));
              continue;
            }
            throw lastError;
          }
          // Non-retryable 4xx (e.g., magic byte rejection, unsupported MIME, oversized)
          throw makeAiError(
            `AI OCR rejected document (${res.status}): ${safeDetail}`,
            res.status === 413
              ? 'FILE_TOO_LARGE'
              : res.status === 415
                ? 'UNSUPPORTED_MEDIA_TYPE'
                : 'AI_VALIDATION_ERROR',
            { status: res.status, retryable: false },
          );
        }

        const rawJson = await res.json().catch(() => null);
        const normalized = normalizeOcrResponse(rawJson);
        const parsed = documentOcrResultSchema.safeParse(normalized);
        if (!parsed.success) {
          logger?.warn(
            { issues: parsed.error.issues.slice(0, 5), correlationId },
            'AI OCR response failed Zod contract validation',
          );
          throw makeAiError(
            'AI OCR response did not match the expected schema contract',
            'AI_INVALID_RESPONSE',
            { retryable: false },
          );
        }

        recordSuccess();
        return parsed.data;
      } catch (err) {
        if (err?.retryable && (err.code === 'AI_UNAVAILABLE' || err.code === 'AI_TIMEOUT')) {
          recordTransientFailure();
          lastError = err;
          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 350));
            continue;
          }
        }
        throw err;
      }
    }

    throw lastError || makeAiError('AI OCR request failed', 'AI_UNAVAILABLE', { retryable: true });
  }

  async function extractDocumentOcrAndEntities({
    buffer,
    fileName,
    mimeType,
    documentType = 'invoice',
    correlationId = '',
  }) {
    if (!isConfigured) {
      throw makeAiError('AI OCR service is not configured', 'AI_NOT_CONFIGURED', {
        retryable: false,
      });
    }
    if (isCircuitOpen()) {
      throw makeAiError('AI OCR circuit breaker is open', 'AI_CIRCUIT_OPEN', {
        retryable: true,
      });
    }

    const endpoint = `${normalizedBaseUrl}/api/v1/document-ai/ocr-and-extract`;
    const headers = {};
    if (serviceToken) headers['X-Service-Token'] = serviceToken;
    if (correlationId) headers['X-Correlation-Id'] = correlationId;

    const maxAttempts = 2;
    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const form = new FormData();
      form.append('file', new Blob([buffer], { type: mimeType || 'application/octet-stream' }), fileName || 'document');
      form.append('document_type', documentType || 'invoice');
      if (correlationId) form.append('correlation_id', correlationId);

      try {
        const res = await fetchWithTimeout(endpoint, { method: 'POST', headers, body: form }, timeoutMs);
        if (!res.ok) {
          const payload = await res.json().catch(() => null);
          const safeDetail = payload?.detail || payload?.error?.message || `HTTP ${res.status}`;
          if (RETRYABLE_STATUSES.has(res.status)) {
            recordTransientFailure();
            lastError = makeAiError(`AI OCR service returned ${res.status}: ${safeDetail}`, 'AI_UNAVAILABLE', {
              status: res.status,
              retryable: true,
            });
            if (attempt < maxAttempts) {
              await new Promise((r) => setTimeout(r, 350));
              continue;
            }
            throw lastError;
          }
          throw makeAiError(`AI OCR rejected document (${res.status}): ${safeDetail}`, 'AI_VALIDATION_ERROR', {
            status: res.status,
            retryable: false,
          });
        }

        const rawJson = await res.json().catch(() => null);
        const normalized = rawJson && typeof rawJson === 'object'
          ? {
              ocr: normalizeOcrResponse(rawJson.ocr),
              entities: normalizeEntityExtractionResponse(rawJson.entities),
            }
          : rawJson;
        const parsed = documentOcrAndExtractResponseSchema.safeParse(normalized);
        if (!parsed.success) {
          logger?.warn(
            { issues: parsed.error.issues.slice(0, 5), correlationId },
            'AI OCR+Extract response failed Zod contract validation',
          );
          throw makeAiError('AI OCR+Extract response did not match the expected schema contract', 'AI_INVALID_RESPONSE', {
            retryable: false,
          });
        }
        recordSuccess();
        return parsed.data;
      } catch (err) {
        if (err?.retryable && (err.code === 'AI_UNAVAILABLE' || err.code === 'AI_TIMEOUT')) {
          recordTransientFailure();
          lastError = err;
          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 350));
            continue;
          }
        }
        throw err;
      }
    }
    throw lastError || makeAiError('AI OCR+Extract request failed', 'AI_UNAVAILABLE', { retryable: true });
  }

  async function extractDocumentEntities({ ocr, documentType = 'invoice', correlationId = '' }) {
    if (!isConfigured) {
      throw makeAiError('AI extraction service is not configured', 'AI_NOT_CONFIGURED', {
        retryable: false,
      });
    }
    if (isCircuitOpen()) {
      throw makeAiError('AI extraction circuit breaker is open', 'AI_CIRCUIT_OPEN', {
        retryable: true,
      });
    }

    const endpoint = `${normalizedBaseUrl}/api/v1/document-ai/extract`;
    const headers = { 'Content-Type': 'application/json' };
    if (serviceToken) headers['X-Service-Token'] = serviceToken;
    if (correlationId) headers['X-Correlation-Id'] = correlationId;

    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ocr: serializeOcrForPython(ocr),
          document_type: documentType || 'invoice',
        }),
      },
      Math.min(timeoutMs, 20_000),
    );
    if (!res.ok) {
      const payload = await res.json().catch(() => null);
      const safeDetail = payload?.detail || payload?.error?.message || `HTTP ${res.status}`;
      throw makeAiError(`AI entity extraction failed (${res.status}): ${safeDetail}`, 'AI_EXTRACTION_ERROR', {
        status: res.status,
        retryable: RETRYABLE_STATUSES.has(res.status),
      });
    }
    const rawJson = await res.json().catch(() => null);
    const parsed = documentEntityExtractionSchema.safeParse(normalizeEntityExtractionResponse(rawJson));
    if (!parsed.success) {
      throw makeAiError('AI entity extraction response did not match schema contract', 'AI_INVALID_RESPONSE', {
        retryable: false,
      });
    }
    recordSuccess();
    return parsed.data;
  }

  async function embedTexts({ texts = [], correlationId = '' }) {
    if (!isMatchingConfigured) {
      throw makeAiError('AI product matching service is not configured', 'AI_NOT_CONFIGURED', {
        retryable: false,
      });
    }
    if (isCircuitOpen()) {
      throw makeAiError('AI service circuit breaker is open', 'AI_CIRCUIT_OPEN', {
        retryable: true,
      });
    }
    const endpoint = `${normalizedBaseUrl}/api/v1/product-matching/embed`;
    const headers = { 'Content-Type': 'application/json' };
    if (serviceToken) headers['X-Service-Token'] = serviceToken;
    if (correlationId) headers['X-Correlation-Id'] = correlationId;

    const maxAttempts = 2;
    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await fetchWithTimeout(
          endpoint,
          { method: 'POST', headers, body: JSON.stringify({ texts }) },
          matchingTimeoutMs,
        );
        if (!res.ok) {
          const payload = await res.json().catch(() => null);
          const safeDetail = payload?.detail || payload?.error?.message || `HTTP ${res.status}`;
          if (RETRYABLE_STATUSES.has(res.status)) {
            recordTransientFailure();
            lastError = makeAiError(`AI embed service returned ${res.status}: ${safeDetail}`, 'AI_UNAVAILABLE', {
              status: res.status,
              retryable: true,
            });
            if (attempt < maxAttempts) {
              await new Promise((r) => setTimeout(r, 350));
              continue;
            }
            throw lastError;
          }
          throw makeAiError(`AI embed failed (${res.status}): ${safeDetail}`, 'AI_VALIDATION_ERROR', {
            status: res.status,
            retryable: false,
          });
        }
        const rawJson = await res.json().catch(() => null);
        const normalized = normalizeEmbedResponse(rawJson);
        const parsed = productMatchEmbedResponseSchema.safeParse(normalized);
        if (!parsed.success) {
          throw makeAiError('AI embed response did not match schema contract', 'AI_INVALID_RESPONSE', {
            retryable: false,
          });
        }
        recordSuccess();
        return parsed.data;
      } catch (err) {
        if (err?.retryable && (err.code === 'AI_UNAVAILABLE' || err.code === 'AI_TIMEOUT')) {
          recordTransientFailure();
          lastError = err;
          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 350));
            continue;
          }
        }
        throw err;
      }
    }
    throw lastError || makeAiError('AI embed request failed', 'AI_UNAVAILABLE', { retryable: true });
  }

  async function matchProducts({
    queries = [],
    catalog = [],
    topK = 5,
    includeMissingEmbeddings = false,
    minScore = 0,
    reranker = null,
    correlationId = '',
  }) {
    if (!isMatchingConfigured) {
      throw makeAiError('AI product matching service is not configured', 'AI_NOT_CONFIGURED', {
        retryable: false,
      });
    }
    if (isCircuitOpen()) {
      throw makeAiError('AI service circuit breaker is open', 'AI_CIRCUIT_OPEN', {
        retryable: true,
      });
    }

    const endpoint = `${normalizedBaseUrl}/api/v1/product-matching/match`;
    const headers = { 'Content-Type': 'application/json' };
    if (serviceToken) headers['X-Service-Token'] = serviceToken;
    if (correlationId) headers['X-Correlation-Id'] = correlationId;

    const payload = {
      queries: queries.map((q) => ({
        query_id: q.queryId ?? null,
        description: q.description,
        sku: q.sku || '',
        brand: q.brand || '',
        model_number: q.modelNumber || '',
        base_unit: q.baseUnit || '',
        pack_quantity: q.packQuantity ?? null,
      })),
      catalog: catalog.map((p) => ({
        id: String(p.id),
        sku: p.sku || '',
        canonical_name: p.canonicalName || '',
        brand: p.brand || '',
        model_number: p.modelNumber || '',
        category: p.category || '',
        description: p.description || '',
        base_unit: p.baseUnit || '',
        specifications: p.specifications && typeof p.specifications === 'object' ? p.specifications : {},
        embedding: Array.isArray(p.embedding) && p.embedding.length > 0 ? p.embedding : null,
      })),
      top_k: topK,
      include_missing_embeddings: Boolean(includeMissingEmbeddings),
      min_score: Number(minScore || 0),
      ...(reranker ? { reranker } : {}),
    };

    const maxAttempts = 2;
    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await fetchWithTimeout(
          endpoint,
          { method: 'POST', headers, body: JSON.stringify(payload) },
          matchingTimeoutMs,
        );
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          const safeDetail = body?.detail || body?.error?.message || `HTTP ${res.status}`;
          if (RETRYABLE_STATUSES.has(res.status)) {
            recordTransientFailure();
            lastError = makeAiError(`AI matching service returned ${res.status}: ${safeDetail}`, 'AI_UNAVAILABLE', {
              status: res.status,
              retryable: true,
            });
            if (attempt < maxAttempts) {
              await new Promise((r) => setTimeout(r, 350));
              continue;
            }
            throw lastError;
          }
          throw makeAiError(`AI matching failed (${res.status}): ${safeDetail}`, 'AI_VALIDATION_ERROR', {
            status: res.status,
            retryable: false,
          });
        }
        const rawJson = await res.json().catch(() => null);
        const normalized = normalizeProductMatchBatchResponse(rawJson);
        const parsed = productMatchBatchResponseSchema.safeParse(normalized);
        if (!parsed.success) {
          logger?.warn(
            { issues: parsed.error.issues.slice(0, 5), correlationId },
            'AI product matching response failed Zod contract validation',
          );
          throw makeAiError('AI matching response did not match schema contract', 'AI_INVALID_RESPONSE', {
            retryable: false,
          });
        }
        recordSuccess();
        return parsed.data;
      } catch (err) {
        if (err?.retryable && (err.code === 'AI_UNAVAILABLE' || err.code === 'AI_TIMEOUT')) {
          recordTransientFailure();
          lastError = err;
          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 350));
            continue;
          }
        }
        throw err;
      }
    }
    throw lastError || makeAiError('AI matching request failed', 'AI_UNAVAILABLE', { retryable: true });
  }

  async function trainProductMatcher({
    feedbackSamples = [],
    includeSyntheticPrior = true,
    correlationId = '',
    timeoutMs = null,
  }) {
    if (!isMatchingConfigured) {
      throw makeAiError('AI product matching service is not configured', 'AI_NOT_CONFIGURED', {
        retryable: false,
      });
    }
    if (isCircuitOpen()) {
      throw makeAiError('AI service circuit breaker is open', 'AI_CIRCUIT_OPEN', {
        retryable: true,
      });
    }

    const endpoint = `${normalizedBaseUrl}/api/v1/product-matching/train`;
    const headers = { 'Content-Type': 'application/json' };
    if (serviceToken) headers['X-Service-Token'] = serviceToken;
    if (correlationId) headers['X-Correlation-Id'] = correlationId;

    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          feedback_samples: feedbackSamples,
          include_synthetic_prior: Boolean(includeSyntheticPrior),
        }),
      },
      timeoutMs && Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : matchingTimeoutMs,
    );
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      const safeDetail = body?.detail || body?.error?.message || `HTTP ${res.status}`;
      throw makeAiError(`AI trainer failed (${res.status}): ${safeDetail}`, 'AI_TRAINING_ERROR', {
        status: res.status,
        retryable: RETRYABLE_STATUSES.has(res.status),
      });
    }
    const rawJson = await res.json().catch(() => null);
    const parsed = productMatchTrainResponseSchema.safeParse(normalizeTrainResponse(rawJson));
    if (!parsed.success) {
      throw makeAiError('AI training response did not match schema contract', 'AI_INVALID_RESPONSE', {
        retryable: false,
      });
    }
    recordSuccess();
    return parsed.data;
  }

  return Object.freeze({
    isEnabled,
    isMatchingEnabled,
    getStatus,
    checkHealth,
    extractDocumentOcr,
    extractDocumentOcrAndEntities,
    extractDocumentEntities,
    embedTexts,
    matchProducts,
    trainProductMatcher,
  });
}

/** Explicit snake_case -> camelCase mapper for Python `TrainRerankerResponse`. */
export function normalizeTrainResponse(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const w = raw.reranker_weights || {};
  return {
    modelType: raw.model_type || 'logistic_reranker_v1',
    rerankerWeights: {
      featureNames: Array.isArray(w.feature_names) ? w.feature_names : [],
      coef: Array.isArray(w.coef) ? w.coef : [],
      intercept: Number(w.intercept ?? 0),
      scalerMean: Array.isArray(w.scaler_mean) ? w.scaler_mean : [],
      scalerScale: Array.isArray(w.scaler_scale) ? w.scaler_scale : [],
      version: Number(w.version ?? 1),
      feedbackCount: Number(w.feedback_count ?? 0),
    },
    feedbackCount: Number(raw.feedback_count ?? 0),
    positiveCount: Number(raw.positive_count ?? 0),
    negativeCount: Number(raw.negative_count ?? 0),
    baselineRowsUsed: Number(raw.baseline_rows_used ?? 0),
    metrics: raw.metrics && typeof raw.metrics === 'object' ? { ...raw.metrics } : {},
    processingMs: Number(raw.processing_ms ?? 0),
  };
}

/** Explicit snake_case -> camelCase mapper for Python `EmbedResponse`. */
export function normalizeEmbedResponse(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  return {
    modelName: raw.model_name,
    embeddingDim: raw.embedding_dim,
    embeddings: Array.isArray(raw.embeddings) ? raw.embeddings : [],
    processingMs: raw.processing_ms ?? 0,
  };
}

/** Explicit snake_case -> camelCase mapper for Python `MatchBatchResponse`. */
export function normalizeProductMatchBatchResponse(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  return {
    matchingEngine: raw.matching_engine,
    modelName: raw.model_name,
    embeddingDim: raw.embedding_dim ?? 0,
    results: Array.isArray(raw.results)
      ? raw.results.map((r) => ({
          queryId: r.query_id ?? null,
          sourceDescription: r.source_description ?? '',
          candidates: Array.isArray(r.candidates)
            ? r.candidates.map((c) => {
                const ev = c.attribute_evidence || {};
                return {
                  productId: c.product_id,
                  sku: c.sku ?? '',
                  canonicalName: c.canonical_name ?? '',
                  semanticSimilarity: c.semantic_similarity ?? null,
                  tokenSimilarity: c.token_similarity ?? 0,
                  attributeScore: c.attribute_score ?? 0,
                  compositeScore: c.composite_score ?? 0,
                  attributeMatchStatus: c.attribute_match_status || 'unknown',
                  attributeEvidence: {
                    skuMatch: Boolean(ev.sku_match),
                    skuConflict: Boolean(ev.sku_conflict),
                    modelMatch: Boolean(ev.model_match),
                    modelConflict: Boolean(ev.model_conflict),
                    brandMatch: Boolean(ev.brand_match),
                    brandConflict: Boolean(ev.brand_conflict),
                    unitMatch: Boolean(ev.unit_match),
                    unitConflict: Boolean(ev.unit_conflict),
                    specMatches: Array.isArray(ev.spec_matches) ? ev.spec_matches : [],
                    specConflicts: Array.isArray(ev.spec_conflicts) ? ev.spec_conflicts : [],
                    numericSpecConflicts: Array.isArray(ev.numeric_spec_conflicts)
                      ? ev.numeric_spec_conflicts
                      : [],
                    extractedModels: Array.isArray(ev.extracted_models) ? ev.extracted_models : [],
                    packQuantityDetected: ev.pack_quantity_detected ?? null,
                  },
                  matchClassification: c.match_classification || 'no_match',
                  modelProbability: c.model_probability ?? null,
                  reasoning: c.reasoning ?? '',
                };
              })
            : [],
        }))
      : [],
    missingEmbeddings: Array.isArray(raw.missing_embeddings)
      ? raw.missing_embeddings.map((m) => ({
          productId: m.product_id,
          embedding: Array.isArray(m.embedding) ? m.embedding : [],
        }))
      : [],
    processingMs: raw.processing_ms ?? 0,
  };
}

export function buildAiClientFromEnv(envConfig, logger = null) {
  const ocrEnabled = Boolean(envConfig?.AI_OCR_ENABLED && envConfig?.AI_SERVICE_URL);
  const matchingEnabled = Boolean(
    envConfig?.AI_SERVICE_URL && (envConfig?.AI_MATCHING_ENABLED ?? envConfig?.AI_OCR_ENABLED),
  );
  return createAiClient({
    baseUrl: envConfig?.AI_SERVICE_URL || '',
    serviceToken: envConfig?.AI_SERVICE_TOKEN || '',
    enabled: ocrEnabled,
    matchingEnabled,
    timeoutMs: envConfig?.AI_OCR_TIMEOUT_MS || DEFAULT_TIMEOUT_MS,
    matchingTimeoutMs: envConfig?.AI_MATCHING_TIMEOUT_MS || 30_000,
    logger,
  });
}
