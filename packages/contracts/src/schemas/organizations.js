/**
 * Validation schemas for organization settings and member management.
 */
import { z } from 'zod';
import { CURRENCIES, MEMBER_STATUSES, ROLES } from '../enums.js';
import { passwordSchema } from './auth.js';

/** Partial update schema for organization profile, currency, budget, and risk configuration. */
export const updateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  defaultCurrency: z.enum(CURRENCIES).optional(),
  timezone: z.string().trim().min(2).max(80).optional(),
  settings: z
    .object({
      lateDeliveryGraceDays: z.number().int().min(0).max(30).optional(),
      // Stored in integer minor units; null disables the monthly budget cap.
      monthlyBudgetMinor: z.number().int().min(0).nullable().optional(),
      defaultSafetyStockDays: z.number().int().min(0).max(180).optional(),
      riskThresholds: z
        .object({
          lowMax: z.number().min(0).max(1),
          mediumMax: z.number().min(0).max(1),
        })
        // Ensure low/medium/high risk bands never overlap or invert.
        .refine((v) => v.lowMax < v.mediumMax, {
          message: 'lowMax must be lower than mediumMax',
        })
        .optional(),
    })
    .optional(),
});

/** Payload for inviting a new user into the active organization. */
export const inviteMemberSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  role: z.enum(ROLES),
  temporaryPassword: passwordSchema.optional(),
});

/** Payload for changing an existing member's role or membership status. */
export const updateMemberSchema = z.object({
  role: z.enum(ROLES).optional(),
  status: z.enum(MEMBER_STATUSES).optional(),
});
