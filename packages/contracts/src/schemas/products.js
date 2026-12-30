/**
 * Validation schemas for canonical products, supplier-product offers, SKU matching, and merging.
 */
import { z } from 'zod';
import {
  CURRENCIES,
  ENTITY_STATUSES,
  MATCH_CLASSIFICATIONS,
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

/** Payload for running hybrid semantic (`all-MiniLM-L6-v2`) + attribute matching against the catalog. */
export const matchProductQuerySchema = z.object({
  description: z.string().trim().min(2).max(300),
  sku: z.string().trim().max(80).optional(),
  brand: z.string().trim().max(100).optional(),
  modelNumber: z.string().trim().max(100).optional(),
  baseUnit: z.enum(PRODUCT_UNITS).optional(),
  packQuantity: z.coerce.number().positive().optional(),
  minScore: z.coerce.number().min(0).max(1).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});

/** Payload for backfilling or refreshing catalog embeddings for the current organization. */
export const backfillProductEmbeddingsSchema = z.object({
  force: z.boolean().default(false),
  sync: z.boolean().default(false),
});

/** Structured attribute evidence returned by Python Product Matching service. */
export const productMatchAttributeEvidenceSchema = z.object({
  skuMatch: z.boolean().default(false),
  skuConflict: z.boolean().default(false),
  modelMatch: z.boolean().default(false),
  modelConflict: z.boolean().default(false),
  brandMatch: z.boolean().default(false),
  brandConflict: z.boolean().default(false),
  unitMatch: z.boolean().default(false),
  unitConflict: z.boolean().default(false),
  specMatches: z.array(z.string()).default([]),
  specConflicts: z.array(z.string()).default([]),
  numericSpecConflicts: z.array(z.string()).default([]),
  extractedModels: z.array(z.string()).default([]),
  packQuantityDetected: z.number().nullable().default(null),
});

/** Single ranked candidate match validated from Python FastAPI. */
export const productMatchCandidateResultSchema = z.object({
  productId: z.string().min(1),
  sku: z.string().default(''),
  canonicalName: z.string().default(''),
  semanticSimilarity: z.number().min(0).max(1).nullable().default(null),
  tokenSimilarity: z.number().min(0).max(1),
  attributeScore: z.number().min(-1).max(1),
  compositeScore: z.number().min(0).max(1),
  attributeMatchStatus: z.enum(['matched', 'partial', 'conflict', 'unknown']),
  attributeEvidence: productMatchAttributeEvidenceSchema,
  matchClassification: z.enum(MATCH_CLASSIFICATIONS),
  modelProbability: z.number().min(0).max(1).nullable().default(null),
  reasoning: z.string().default(''),
});

/** Payload for manually triggering per-organization reranker retraining. */
export const retrainProductMatcherSchema = z.object({
  includeSyntheticPrior: z.boolean().default(true),
});

/** Response contract for `POST /api/v1/product-matching/train`. */
export const productMatchTrainResponseSchema = z.object({
  modelType: z.string().min(1),
  rerankerWeights: z.object({
    featureNames: z.array(z.string()).min(1),
    coef: z.array(z.number().finite()).min(1),
    intercept: z.number().finite(),
    scalerMean: z.array(z.number().finite()).default([]),
    scalerScale: z.array(z.number().finite()).default([]),
    version: z.number().int().min(1).default(1),
    feedbackCount: z.number().int().min(0).default(0),
  }),
  feedbackCount: z.number().int().min(0),
  positiveCount: z.number().int().min(0),
  negativeCount: z.number().int().min(0),
  baselineRowsUsed: z.number().int().min(0),
  metrics: z.record(z.union([z.number(), z.string()])).default({}),
  processingMs: z.number().min(0),
});

/** Response contract for `POST /api/v1/product-matching/embed`. */
export const productMatchEmbedResponseSchema = z.object({
  modelName: z.string().min(1),
  embeddingDim: z.number().int().min(1),
  embeddings: z.array(z.array(z.number().finite())),
  processingMs: z.number().min(0),
});

/** Response contract for `POST /api/v1/product-matching/match`. */
export const productMatchBatchResponseSchema = z.object({
  matchingEngine: z.enum(['hybrid_minilm_v2_and_attributes', 'token_and_attributes_fallback']),
  modelName: z.string().min(1),
  embeddingDim: z.number().int().min(0),
  results: z.array(
    z.object({
      queryId: z.string().nullable().default(null),
      sourceDescription: z.string(),
      candidates: z.array(productMatchCandidateResultSchema),
    }),
  ),
  missingEmbeddings: z
    .array(
      z.object({
        productId: z.string().min(1),
        embedding: z.array(z.number().finite()),
      }),
    )
    .default([]),
  processingMs: z.number().min(0),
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
