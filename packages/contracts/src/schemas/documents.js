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
