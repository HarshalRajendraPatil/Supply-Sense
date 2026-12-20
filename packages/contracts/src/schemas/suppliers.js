import { z } from 'zod';
import { CURRENCIES, SUPPLIER_STATUSES } from '../enums.js';

export const createSupplierSchema = z.object({
  name: z.string().trim().min(2, 'Supplier name is required').max(180),
  code: z.string().trim().max(40).default(''),
  taxId: z.string().trim().max(60).default(''),
  contactName: z.string().trim().max(120).default(''),
  email: z.string().trim().email('Valid email required').or(z.literal('')).default(''),
  phone: z.string().trim().max(40).default(''),
  address: z.string().trim().max(300).default(''),
  paymentTerms: z.string().trim().max(80).default('Net 30'),
  defaultCurrency: z.enum(CURRENCIES).default('INR'),
  quotedLeadTimeDays: z.number().int().min(0).max(365).default(7),
  notes: z.string().trim().max(1000).default(''),
});

export const updateSupplierSchema = createSupplierSchema.partial().extend({
  status: z.enum(SUPPLIER_STATUSES).optional(),
});
