import { z } from 'zod';
import { CURRENCIES } from '../enums.js';
import { objectIdSchema } from '../pagination.js';

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Z]/, 'Password must include at least one uppercase letter')
  .regex(/[a-z]/, 'Password must include at least one lowercase letter')
  .regex(/[0-9]/, 'Password must include at least one number');

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Full name is required').max(120),
  email: z.string().trim().email('Valid email address is required').max(180),
  password: passwordSchema,
  organizationName: z.string().trim().min(2, 'Organization name is required').max(160),
  defaultCurrency: z.enum(CURRENCIES).default('INR'),
  timezone: z.string().trim().min(2).max(80).default('Asia/Kolkata'),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
  password: z.string().min(1, 'Password is required'),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, 'Valid reset token is required'),
  newPassword: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: passwordSchema,
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  notificationPreferences: z
    .object({
      lowStock: z.boolean().optional(),
      priceAnomaly: z.boolean().optional(),
      supplierRisk: z.boolean().optional(),
      documentEvents: z.boolean().optional(),
      recommendations: z.boolean().optional(),
      inApp: z.boolean().optional(),
      email: z.boolean().optional(),
    })
    .optional(),
});

export const switchOrganizationSchema = z.object({
  organizationId: objectIdSchema,
});
