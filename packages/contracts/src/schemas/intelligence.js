/**
 * Validation schemas for AI/intelligence endpoints and background job listing filters.
 */
import { z } from 'zod';
import { ANOMALY_REVIEW_STATUSES, JOB_STATUSES } from '../enums.js';
import { objectIdSchema, paginationQuerySchema } from '../pagination.js';

/** Payload for queueing a demand forecast run (accepts string or numeric horizon presets). */
export const triggerForecastSchema = z.object({
  productIds: z.array(objectIdSchema).max(250).optional(),
  warehouseId: objectIdSchema.optional(),
  horizonDays: z.enum(['7', '14', '30', '90']).or(z.number().refine((v) => [7, 14, 30, 90].includes(v))).default(14),
});

/** Payload for recording a human review decision on a price anomaly (excludes `pending_review`). */
export const reviewAnomalySchema = z.object({
  reviewStatus: z.enum(ANOMALY_REVIEW_STATUSES.filter((s) => s !== 'pending_review')),
  notes: z.string().trim().max(1000).default(''),
  dismissReason: z.string().trim().max(400).optional(),
});

/** Payload for sending a message to the AI procurement assistant. */
export const assistantChatSchema = z.object({
  conversationId: objectIdSchema.optional(),
  message: z.string().trim().min(1).max(2000),
});

/** Typed query filter schema for `GET /api/v1/jobs`. */
export const listJobsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(JOB_STATUSES).optional(),
  jobType: z.string().trim().max(80).optional(),
});
