import { z } from 'zod';
import { CURRENCIES, DOCUMENT_TYPES, PRODUCT_UNITS } from '../enums.js';
import { objectIdSchema } from '../pagination.js';

export const ALLOWED_DOCUMENT_MIME_TYPES = Object.freeze([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

export const initiateUploadSchema = z.object({
  documentType: z.enum(DOCUMENT_TYPES),
  originalFileName: z.string().trim().min(1).max(240),
  mimeType: z.enum(ALLOWED_DOCUMENT_MIME_TYPES),
  fileSize: z.number().int().positive(),
  supplierId: objectIdSchema.nullable().optional(),
});

export const completeUploadSchema = z.object({
  sha256: z.string().trim().regex(/^[0-9a-fA-F]{64}$/).optional(),
});

export const extractedFieldSchema = z.object({
  value: z.union([z.string(), z.number(), z.null()]).optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  page: z.number().int().min(1).nullable().optional(),
  validationStatus: z.enum(['valid', 'needs_review', 'invalid', 'manual']).default('manual'),
});

export const updateExtractionSchema = z.object({
  supplierId: objectIdSchema.nullable().optional(),
  supplierName: z.string().trim().max(200).optional(),
  invoiceNumber: z.string().trim().max(80).optional(),
  invoiceDate: z.string().trim().max(40).optional(),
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

export const approveDocumentSchema = z.object({
  supplierId: objectIdSchema.optional(),
  invoiceNumber: z.string().trim().min(1).max(80).optional(),
  invoiceDate: z.string().optional(),
  purchaseOrderId: objectIdSchema.nullable().optional(),
  currency: z.enum(CURRENCIES).optional(),
  notes: z.string().trim().max(1000).default(''),
  extraction: updateExtractionSchema.optional(),
});

export const rejectDocumentSchema = z.object({
  reason: z.string().trim().max(500).default(''),
});
