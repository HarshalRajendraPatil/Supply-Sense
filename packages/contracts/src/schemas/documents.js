/**
 * Validation schemas for the 2-step document upload pipeline, extraction editing,
 * and approval/rejection workflows.
 */
import { z } from 'zod';
import { CURRENCIES, DOCUMENT_TYPES, PRODUCT_UNITS } from '../enums.js';
import { objectIdSchema } from '../pagination.js';

/** Allow-listed MIME types accepted for document uploads (also verified via magic bytes server-side). */
export const ALLOWED_DOCUMENT_MIME_TYPES = Object.freeze([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

/** Step 1 payload: registers a document record and requests a signed local or S3 upload URL. */
export const initiateUploadSchema = z.object({
  documentType: z.enum(DOCUMENT_TYPES),
  originalFileName: z.string().trim().min(1).max(240),
  mimeType: z.enum(ALLOWED_DOCUMENT_MIME_TYPES),
  fileSize: z.number().int().positive(),
  supplierId: objectIdSchema.nullable().optional(),
});

/** Step 2 payload: marks upload complete with an optional client-computed SHA-256 checksum. */
export const completeUploadSchema = z.object({
  sha256: z.string().trim().regex(/^[0-9a-fA-F]{64}$/).optional(),
});

/** Metadata wrapper for an individual extracted field with confidence and source page info. */
export const extractedFieldSchema = z.object({
  value: z.union([z.string(), z.number(), z.null()]).optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  page: z.number().int().min(1).nullable().optional(),
  validationStatus: z.enum(['valid', 'needs_review', 'invalid', 'manual']).default('manual'),
});

/** Payload for saving manual or OCR-assisted edits to extracted document fields. */
export const updateExtractionSchema = z.object({
  supplierId: objectIdSchema.nullable().optional(),
  warehouseId: objectIdSchema.nullable().optional(),
  purchaseOrderId: objectIdSchema.nullable().optional(),
  supplierName: z.string().trim().max(200).optional(),
  invoiceNumber: z.string().trim().max(80).optional(),
  invoiceDate: z.string().trim().max(40).optional(),
  promisedDeliveryDate: z.string().trim().max(40).optional(),
  validUntil: z.string().trim().max(40).optional(),
  leadTimeDays: z.number().int().min(0).max(365).nullable().optional(),
  paymentTerms: z.string().trim().max(80).optional(),
  supplierTaxId: z.string().trim().max(60).optional(),
  currency: z.enum(CURRENCIES).optional(),
  lineItems: z
    .array(
      z.object({
        productId: objectIdSchema.nullable().optional(),
        description: z.string().trim().min(1).max(300),
        quantity: z.number().positive(),
        unit: z.enum(PRODUCT_UNITS).default('unit'),
        unitPriceMinor: z.number().int().min(0),
        discountPercent: z.number().min(0).max(100).default(0),
        taxPercent: z.number().min(0).max(100).default(0),
        confidence: z.number().min(0).max(1).nullable().optional(),
      }),
    )
    .max(200)
    .optional(),
  notes: z.string().trim().max(1000).optional(),
  markAwaitingReview: z.boolean().optional(),
});

/**
 * Payload for approving a reviewed document into its target domain record
 * (invoice, purchase order, quotation, or delivery receipt depending on `documentType`).
 */
export const approveDocumentSchema = z.object({
  supplierId: objectIdSchema.optional(),
  warehouseId: objectIdSchema.nullable().optional(),
  invoiceNumber: z.string().trim().min(1).max(80).optional(),
  orderNumber: z.string().trim().min(1).max(80).optional(),
  quotationNumber: z.string().trim().min(1).max(80).optional(),
  invoiceDate: z.string().optional(),
  promisedDeliveryDate: z.string().optional(),
  validUntil: z.string().nullable().optional(),
  leadTimeDays: z.number().int().min(0).max(365).nullable().optional(),
  actualDeliveryDate: z.string().optional(),
  receiveIntoInventory: z.boolean().optional(),
  purchaseOrderId: objectIdSchema.nullable().optional(),
  currency: z.enum(CURRENCIES).optional(),
  notes: z.string().trim().max(1000).default(''),
  extraction: updateExtractionSchema.optional(),
});

/** Payload for rejecting a document during review. */
export const rejectDocumentSchema = z.object({
  reason: z.string().trim().max(500).default(''),
});

// --- Phase C Chunk 1: Document OCR & Layout Extraction Contract ---

export const OCR_PAGE_METHODS = Object.freeze([
  'pymupdf_text',
  'ocr',
  'hybrid_text_plus_ocr',
  'tabular_native',
]);

export const OCR_LAYOUT_REGION_TYPES = Object.freeze([
  'header',
  'parties',
  'metadata',
  'table',
  'totals',
  'notes_footer',
  'unknown',
]);

export const ocrBoundingBoxSchema = z.object({
  x0: z.number().min(0),
  y0: z.number().min(0),
  x1: z.number().min(0),
  y1: z.number().min(0),
  normX0: z.number().min(0).max(1),
  normY0: z.number().min(0).max(1),
  normX1: z.number().min(0).max(1),
  normY1: z.number().min(0).max(1),
});

export const ocrLineSchema = z.object({
  lineIndex: z.number().int().min(0),
  page: z.number().int().min(1),
  text: z.string(),
  bbox: ocrBoundingBoxSchema,
  confidence: z.number().min(0).max(1),
  avgFontSize: z.number().min(0).nullable().optional(),
  regionType: z.enum(OCR_LAYOUT_REGION_TYPES).default('unknown'),
});

export const ocrLayoutRegionSchema = z.object({
  regionId: z.string(),
  regionType: z.enum(OCR_LAYOUT_REGION_TYPES),
  page: z.number().int().min(1),
  bbox: ocrBoundingBoxSchema,
  lineIndices: z.array(z.number().int().min(0)).default([]),
  text: z.string(),
  confidence: z.number().min(0).max(1),
});

export const ocrTableSchema = z.object({
  tableId: z.string(),
  page: z.number().int().min(1),
  sheetName: z.string().nullable().optional(),
  headers: z.array(z.string()).default([]),
  rows: z.array(z.array(z.string())).default([]),
  bbox: ocrBoundingBoxSchema.nullable().optional(),
  confidence: z.number().min(0).max(1),
  extractionMethod: z.enum([
    'pymupdf_table_finder',
    'geometry_column_clustering',
    'tabular_native',
  ]),
});

export const ocrKeyValuePairSchema = z.object({
  key: z.string(),
  value: z.string(),
  page: z.number().int().min(1),
  regionType: z.enum(OCR_LAYOUT_REGION_TYPES).default('metadata'),
  bbox: ocrBoundingBoxSchema.nullable().optional(),
  confidence: z.number().min(0).max(1),
});

export const ocrSecurityFlagSchema = z.object({
  code: z.string(),
  severity: z.enum(['info', 'warning']),
  page: z.number().int().min(1).nullable().optional(),
  message: z.string(),
  excerpt: z.string().default(''),
});

export const ocrPageResultSchema = z.object({
  page: z.number().int().min(1),
  width: z.number().positive(),
  height: z.number().positive(),
  method: z.enum(OCR_PAGE_METHODS),
  engineUsed: z.string(),
  skewAngleDeg: z.number().default(0),
  preprocessingApplied: z.array(z.string()).default([]),
  imageCoverageRatio: z.number().min(0).max(1).default(0),
  rawText: z.string(),
  avgConfidence: z.number().min(0).max(1),
  needsReview: z.boolean().default(false),
  lines: z.array(ocrLineSchema).default([]),
  regions: z.array(ocrLayoutRegionSchema).default([]),
  tables: z.array(ocrTableSchema).default([]),
  keyValuePairs: z.array(ocrKeyValuePairSchema).default([]),
  processingMs: z.number().min(0),
});

/** Canonical camelCase OCR & layout extraction contract persisted on `Document.ocr`. */
export const documentOcrResultSchema = z.object({
  schemaVersion: z.string().default('1.0.0'),
  fileName: z.string(),
  mimeType: z.enum(ALLOWED_DOCUMENT_MIME_TYPES),
  fileSizeBytes: z.number().int().positive(),
  fileSha256: z.string().length(64),
  pageCount: z.number().int().min(1),
  engineSummary: z.record(z.string(), z.number().int().min(0)).default({}),
  rawText: z.string(),
  avgConfidence: z.number().min(0).max(1),
  needsReview: z.boolean().default(false),
  reviewReasons: z.array(z.string()).default([]),
  untrustedContent: z.boolean().default(true),
  securityFlags: z.array(ocrSecurityFlagSchema).default([]),
  pages: z.array(ocrPageResultSchema).default([]),
  tables: z.array(ocrTableSchema).default([]),
  keyValuePairs: z.array(ocrKeyValuePairSchema).default([]),
  totalProcessingMs: z.number().min(0),
});

// --- Phase C Chunk 2: Structured NLP Entity Extraction Contract ---

export const extractionFieldMetaSchema = z.object({
  confidence: z.number().min(0).max(1),
  page: z.number().int().min(1).nullable().optional(),
  validationStatus: z.enum(['valid', 'needs_review', 'invalid', 'missing']).default('valid'),
  source: z
    .enum(['kv_pair', 'table_summary', 'header_text', 'raw_text', 'derived', 'catalog_match'])
    .default('kv_pair'),
  evidence: z.string().default(''),
  matchedBy: z.string().nullable().optional(),
});

export const extractedLineItemEntitySchema = z.object({
  sku: z.string().default(''),
  description: z.string().min(1),
  quantity: z.number().positive(),
  unit: z.string().default('unit'),
  unitPriceMinor: z.number().int().min(0).default(0),
  discountPercent: z.number().min(0).max(100).default(0),
  taxPercent: z.number().min(0).max(100).default(0),
  lineTotalMinor: z.number().int().min(0).nullable().optional(),
  confidence: z.number().min(0).max(1),
  page: z.number().int().min(1).default(1),
  rawRow: z.string().default(''),
});

export const extractionValidationIssueSchema = z.object({
  code: z.string(),
  severity: z.enum(['info', 'warning']).default('warning'),
  field: z.string().default(''),
  message: z.string(),
});

/** Canonical camelCase contract for Python Chunk 2 NLP entity extraction. */
export const documentEntityExtractionSchema = z.object({
  schemaVersion: z.string().default('1.0.0'),
  documentType: z.enum(DOCUMENT_TYPES).default('invoice'),
  supplierName: z.string().default(''),
  supplierCode: z.string().default(''),
  supplierTaxId: z.string().default(''),
  buyerTaxId: z.string().default(''),
  warehouseName: z.string().default(''),
  documentNumber: z.string().default(''),
  documentDate: z.string().default(''),
  dueDate: z.string().default(''),
  promisedDeliveryDate: z.string().default(''),
  validUntil: z.string().default(''),
  leadTimeDays: z.number().int().min(0).max(365).nullable().optional(),
  poReference: z.string().default(''),
  paymentTerms: z.string().default(''),
  currency: z.string().default(''),
  subtotalMinor: z.number().int().min(0).nullable().optional(),
  discountMinor: z.number().int().min(0).nullable().optional(),
  taxMinor: z.number().int().min(0).nullable().optional(),
  totalAmountMinor: z.number().int().min(0).nullable().optional(),
  lineItems: z.array(extractedLineItemEntitySchema).default([]),
  fieldMeta: z.record(z.string(), extractionFieldMetaSchema).default({}),
  validationIssues: z.array(extractionValidationIssueSchema).default([]),
  avgConfidence: z.number().min(0).max(1),
  needsReview: z.boolean().default(false),
  untrustedContent: z.boolean().default(true),
  processingMs: z.number().min(0).default(0),
});

export const documentOcrAndExtractResponseSchema = z.object({
  ocr: documentOcrResultSchema,
  entities: documentEntityExtractionSchema,
});
