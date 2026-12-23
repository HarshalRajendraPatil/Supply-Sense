/**
 * Validation schemas for listing and filtering in-app notifications.
 */
import { z } from 'zod';

/** Query parameters for `GET /api/v1/notifications` (`unreadOnly` parses string query flags to boolean). */
export const listNotificationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  unreadOnly: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
