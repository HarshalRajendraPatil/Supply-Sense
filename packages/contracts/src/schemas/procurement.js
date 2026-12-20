import { z } from 'zod';
import {
  CURRENCIES,
  INVOICE_APPROVAL_STATUSES,
  PO_STATUSES,
  PRODUCT_UNITS,
  RECOMMENDATION_DECISIONS,
} from '../enums.js';
import { objectIdSchema } from '../pagination.js';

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
  orderDate: z.string().optional(),
  promisedDeliveryDate: z.string().min(8),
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
  invoiceDate: z.string().min(8),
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

export const createDeliverySchema = z.object({
  purchaseOrderId: objectIdSchema,
  actualDeliveryDate: z.string().min(8),
  deliveredItems: z
    .array(
      z.object({
        productId: objectIdSchema,
        quantityDelivered: z.number().min(0),
        qualityIssue: z.boolean().default(false),
        notes: z.string().trim().max(300).default(''),
      }),
    )
    .min(1)
    .max(200),
  receiveIntoInventory: z.boolean().default(true),
  isCancelled: z.boolean().default(false),
  notes: z.string().trim().max(500).default(''),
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
  recommendedOrderDate: z.string().optional(),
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
  startDate: z.string().min(8),
  endDate: z.string().min(8),
  randomSeed: z.number().int().default(42),
  parameters: z.record(z.string(), z.unknown()).default({}),
});
