import { z } from 'zod';

/** Validates a 24-character hexadecimal MongoDB ObjectId string. */
export const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character hex identifier');

/**
 * Base query schema for paginated list endpoints.
 * Uses `.passthrough()` so domain-specific filters (e.g. `status`, `includeArchived`, `supplierId`)
 * are preserved instead of being stripped by Zod during validation.
 */
export const paginationQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(120).optional(),
    sortBy: z.string().trim().max(60).optional(),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .passthrough();
