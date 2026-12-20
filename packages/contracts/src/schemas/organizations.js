import { z } from 'zod';
import { CURRENCIES, MEMBER_STATUSES, ROLES } from '../enums.js';
import { passwordSchema } from './auth.js';

export const updateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  defaultCurrency: z.enum(CURRENCIES).optional(),
  timezone: z.string().trim().min(2).max(80).optional(),
  settings: z
    .object({
      lateDeliveryGraceDays: z.number().int().min(0).max(30).optional(),
      monthlyBudgetMinor: z.number().int().min(0).nullable().optional(),
      defaultSafetyStockDays: z.number().int().min(0).max(180).optional(),
      riskThresholds: z
        .object({
          lowMax: z.number().min(0).max(1),
          mediumMax: z.number().min(0).max(1),
        })
        .refine((v) => v.lowMax < v.mediumMax, {
          message: 'lowMax must be lower than mediumMax',
        })
        .optional(),
    })
    .optional(),
});

export const inviteMemberSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  role: z.enum(ROLES),
  temporaryPassword: passwordSchema.optional(),
});

export const updateMemberSchema = z.object({
  role: z.enum(ROLES).optional(),
  status: z.enum(MEMBER_STATUSES).optional(),
});
