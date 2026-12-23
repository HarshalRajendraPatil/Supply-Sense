/**
 * Validation schemas for creating and updating supplier records.
 */
import { z } from 'zod';
import { CURRENCIES, SUPPLIER_STATUSES } from '../enums.js';

/** Payload for creating a new supplier profile. */
export const createSupplierSchema = z.object({
  name: z.string().trim().min(2, 'Supplier name is required').max(180),
  code: z.string().trim().max(40).default(''),
  taxId: z.string().trim().max(60).default(''),
  contactName: z.string().trim().max(120).default(''),
  // Allow empty string so optional email fields from forms pass validation.
  email: z.string().trim().email('Valid email required').or(z.literal('')).default(''),
  phone: z.string().trim().max(40).default(''),
  address: z.string().trim().max(300).default(''),
  paymentTerms: z.string().trim().max(80).default('Net 30'),
  defaultCurrency: z.enum(CURRENCIES).default('INR'),
  quotedLeadTimeDays: z.number().int().min(0).max(365).default(7),
  notes: z.string().trim().max(1000).default(''),
});

/** Partial update schema; also supports transitioning supplier lifecycle `status`. */
export const updateSupplierSchema = createSupplierSchema.partial().extend({
  status: z.enum(SUPPLIER_STATUSES).optional(),
});
