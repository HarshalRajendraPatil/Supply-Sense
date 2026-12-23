/**
 * Validation schemas for inventory ledger movements, stock thresholds, and sales history entries.
 */
import { z } from 'zod';
import { AVAILABILITY_STATUSES, MOVEMENT_TYPES } from '../enums.js';
import { objectIdSchema } from '../pagination.js';
import { isValidCalendarDate } from './procurement.js';

/** Payload for posting an append-only stock movement against a product/warehouse balance. */
export const createMovementSchema = z.object({
  productId: objectIdSchema,
  warehouseId: objectIdSchema,
  movementType: z.enum(MOVEMENT_TYPES),
  quantity: z.number().positive('Quantity must be greater than zero'),
  referenceType: z
    .enum(['manual', 'purchase_order', 'delivery', 'sales_order', 'transfer', 'import'])
    .default('manual'),
  referenceId: z.string().trim().max(120).optional(),
  // Optional client key ensuring duplicate retries do not double-post the movement.
  idempotencyKey: z.string().trim().min(4).max(160).optional(),
  notes: z.string().trim().max(500).default(''),
  occurredAt: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
});

/** Payload for overriding per-warehouse reorder point, safety stock, or max stock cap. */
export const updateBalanceThresholdsSchema = z.object({
  reorderPoint: z.number().int().min(0).optional(),
  safetyStock: z.number().int().min(0).optional(),
  maxStockLevel: z.number().int().min(0).nullable().optional(),
});

/** Payload for recording a sales history row (optionally deducting on-hand inventory). */
export const recordSalesEntrySchema = z.object({
  productId: objectIdSchema,
  warehouseId: objectIdSchema,
  date: z.string().trim().min(8).refine(isValidCalendarDate, { message: 'Invalid date format' }),
  quantitySold: z.number().min(0),
  availabilityStatus: z.enum(AVAILABILITY_STATUSES).default('available'),
  sourceReference: z.string().trim().max(120).default('manual'),
  deductInventory: z.boolean().default(true),
});
