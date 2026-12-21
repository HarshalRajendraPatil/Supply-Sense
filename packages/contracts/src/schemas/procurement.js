import { z } from 'zod';
import {
  CURRENCIES,
  INVOICE_APPROVAL_STATUSES,
  PO_STATUSES,
  PRODUCT_UNITS,
  RECOMMENDATION_DECISIONS,
} from '../enums.js';
import { objectIdSchema } from '../pagination.js';

export function isValidCalendarDate(raw) {
  const s = String(raw || '').trim();
  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  const ts = Date.parse(s);
  return Number.isFinite(ts);
}

const dateStringSchema = z.string().trim().min(8).refine(isValidCalendarDate, {
  message: 'Invalid date format',
});

export const lineItemSchema = z.object({
  productId: objectIdSchema.nullable().optional(),
  description: z.string().trim().min(1).max(300),
  quantity: z.number().positive(),
  unit: z.enum(PRODUCT_UNITS).default('unit'),
  unitPriceMinor: z.number().int().min(0),
  discountPercent: z.number().min(0).max(100).default(0),
  taxPercent: z.number().min(0).max(100).default(0),
});

export const createPurchaseOrderSchema = z.object({
  supplierId: objectIdSchema,
  warehouseId: objectIdSchema,
  orderNumber: z.string().trim().min(2).max(80),
  orderDate: dateStringSchema.optional(),
  promisedDeliveryDate: dateStringSchema,
  currency: z.enum(CURRENCIES).default('INR'),
  lineItems: z.array(lineItemSchema).min(1, 'At least one line item is required').max(200),
  notes: z.string().trim().max(1000).default(''),
});

export const updatePurchaseOrderStatusSchema = z.object({
  status: z.enum(PO_STATUSES),
  notes: z.string().trim().max(500).optional(),
});

export const createInvoiceSchema = z.object({
  supplierId: objectIdSchema,
  purchaseOrderId: objectIdSchema.nullable().optional(),
  documentId: objectIdSchema.nullable().optional(),
  invoiceNumber: z.string().trim().min(1).max(80),
  invoiceDate: dateStringSchema,
  paymentTerms: z.string().trim().max(80).default('Net 30'),
  supplierTaxId: z.string().trim().max(60).default(''),
  currency: z.enum(CURRENCIES).default('INR'),
  lineItems: z.array(lineItemSchema).min(1).max(200),
  notes: z.string().trim().max(1000).default(''),
});

export const updateInvoiceApprovalSchema = z.object({
  approvalStatus: z.enum(INVOICE_APPROVAL_STATUSES),
  notes: z.string().trim().max(500).optional(),
});

const deliveredItemInputSchema = z.object({
  productId: objectIdSchema,
  quantityDelivered: z.number().min(0),
  qualityIssue: z.boolean().default(false),
  notes: z.string().trim().max(300).default(''),
});

export const createDeliverySchema = z.object({
  purchaseOrderId: objectIdSchema,
  actualDeliveryDate: dateStringSchema,
  deliveredItems: z.array(deliveredItemInputSchema).min(1).max(200),
  receiveIntoInventory: z.boolean().default(true),
  isCancelled: z.boolean().default(false),
  notes: z.string().trim().max(500).default(''),
});

export const updateDeliverySchema = z.object({
  actualDeliveryDate: dateStringSchema.optional(),
  deliveredItems: z.array(deliveredItemInputSchema).min(1).max(200).optional(),
  receiveIntoInventory: z.boolean().optional(),
  isCancelled: z.boolean().optional(),
  notes: z.string().trim().max(500).optional(),
});

export const generateRecommendationsSchema = z.object({
  warehouseId: objectIdSchema.optional(),
  lookbackDays: z.number().int().min(7).max(365).default(30),
  horizonDays: z.number().int().min(7).max(180).default(14),
  async: z.boolean().default(false),
});

export const modifyRecommendationSchema = z.object({
  recommendedQuantity: z.number().int().positive().optional(),
  supplierId: objectIdSchema.optional(),
  recommendedOrderDate: dateStringSchema.optional(),
  comments: z.string().trim().max(1000).default(''),
});

export const recommendationDecisionSchema = z.object({
  decision: z.enum(RECOMMENDATION_DECISIONS),
  comments: z.string().trim().max(1000).default(''),
  createDraftPurchaseOrder: z.boolean().default(false),
});

export const recommendationActionBodySchema = recommendationDecisionSchema.omit({
  decision: true,
});

export const createSimulationSchema = z.object({
  policyName: z.string().trim().min(2).max(120),
  startDate: dateStringSchema,
  endDate: dateStringSchema,
  randomSeed: z.number().int().default(42),
  parameters: z.record(z.string(), z.unknown()).default({}),
});
