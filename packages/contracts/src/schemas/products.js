/**
 * Validation schemas for canonical products, supplier-product offers, SKU matching, and merging.
 */
import { z } from 'zod';
import {
  CURRENCIES,
  ENTITY_STATUSES,
  MATCH_DECISIONS,
  PRODUCT_UNITS,
} from '../enums.js';
import { objectIdSchema } from '../pagination.js';

/**
 * Arbitrary key-value technical attributes for a product (e.g. voltage, dimensions).
 * Rejects keys starting with `$` or containing `.` to prevent MongoDB operator/path injection.
 */
export const productSpecificationsSchema = z
  .record(
    z
      .string()
      .trim()
      .min(1, 'Specification key cannot be empty')
      .max(60, 'Specification key must be at most 60 characters')
      .refine((k) => !k.startsWith('$') && !k.includes('.'), {
        message: 'Specification key cannot start with "$" or contain "."',
      }),
    z.union([z.string().max(300), z.number().finite(), z.boolean()]),
  )
  .default({});

/** Payload for creating a canonical catalog product (SKU). */
export const createProductSchema = z.object({
  sku: z.string().trim().min(1, 'SKU is required').max(80),
  canonicalName: z.string().trim().min(2, 'Product name is required').max(200),
  category: z.string().trim().max(100).default('General'),
  brand: z.string().trim().max(100).default(''),
  modelNumber: z.string().trim().max(100).default(''),
  description: z.string().trim().max(1000).default(''),
  specifications: productSpecificationsSchema,
  baseUnit: z.enum(PRODUCT_UNITS).default('unit'),
  defaultReorderPoint: z.number().int().min(0).default(0),
  defaultSafetyStock: z.number().int().min(0).default(0),
  defaultMaxStock: z.number().int().min(0).nullable().default(null),
  standardCostMinor: z.number().int().min(0).default(0),
  currency: z.enum(CURRENCIES).default('INR'),
});

/** Partial update schema for a product; also allows archiving/restoring via `status`. */
export const updateProductSchema = createProductSchema
  .partial()
  .extend({
    status: z.enum(ENTITY_STATUSES).optional(),
  });

/** Payload for creating or updating a supplier-specific offer linked to a canonical product. */
export const upsertSupplierProductSchema = z.object({
  supplierId: objectIdSchema,
  supplierProductName: z.string().trim().min(1).max(200),
  supplierProductCode: z.string().trim().max(80).default(''),
  // Number of base units inside one quoted pack (used to normalize unit pricing).
  packQuantity: z.number().positive().default(1),
  quotedUnit: z.enum(PRODUCT_UNITS).default('unit'),
  lastKnownPriceMinor: z.number().int().min(0),
  currency: z.enum(CURRENCIES).default('INR'),
  moq: z.number().int().min(1).default(1),
  leadTimeDays: z.number().int().min(0).max(365).default(7),
  maxSupplyCapacity: z.number().int().min(1).nullable().default(null),
  isPreferred: z.boolean().default(false),
});

/** Payload for running deterministic text/attribute matching against the product catalog. */
export const matchProductQuerySchema = z.object({
  description: z.string().trim().min(2).max(300),
  brand: z.string().trim().max(100).optional(),
  modelNumber: z.string().trim().max(100).optional(),
  baseUnit: z.enum(PRODUCT_UNITS).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});

/** Human review decision for a stored match candidate (excludes `pending`). */
export const confirmProductMatchSchema = z.object({
  decision: z.enum(MATCH_DECISIONS.filter((d) => d !== 'pending')),
  candidateProductId: objectIdSchema.optional(),
  reviewReason: z.string().trim().max(500).default(''),
});

/** Payload for transactionally merging a duplicate `sourceProductId` into `targetProductId`. */
export const mergeProductsSchema = z.object({
  sourceProductId: objectIdSchema,
  targetProductId: objectIdSchema,
  reason: z.string().trim().min(2).max(500).default('Manual catalog deduplication'),
});
