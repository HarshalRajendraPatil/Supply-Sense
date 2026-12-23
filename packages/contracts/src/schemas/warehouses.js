/**
 * Validation schemas for creating and updating organization warehouses.
 */
import { z } from 'zod';
import { ENTITY_STATUSES } from '../enums.js';

/** Payload for registering a new warehouse location. */
export const createWarehouseSchema = z.object({
  name: z.string().trim().min(2).max(140),
  code: z.string().trim().min(1).max(32).optional(),
  location: z.string().trim().max(240).default(''),
  // Null indicates no hard unit capacity limit.
  capacityUnits: z.number().int().min(0).nullable().default(null),
  isDefault: z.boolean().default(false),
});

/** Partial update payload; also supports soft-archiving/restoring via `status`. */
export const updateWarehouseSchema = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  code: z.string().trim().min(1).max(32).optional(),
  location: z.string().trim().max(240).optional(),
  capacityUnits: z.number().int().min(0).nullable().optional(),
  isDefault: z.boolean().optional(),
  status: z.enum(ENTITY_STATUSES).optional(),
});
