import mongoose from 'mongoose';
import {
  CURRENCIES,
  INVOICE_APPROVAL_STATUSES,
  PRODUCT_UNITS,
} from '@supplysense/contracts';

const invoiceLineSubSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    quantity: { type: Number, required: true, min: 0.001 },
    unit: { type: String, enum: PRODUCT_UNITS, default: 'unit' },
    unitPriceMinor: { type: Number, required: true, min: 0 },
    normalizedUnitPriceMinor: { type: Number, default: null },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    taxPercent: { type: Number, default: 0, min: 0, max: 100 },
    lineTotalMinor: { type: Number, required: true, min: 0 },
    confidence: { type: Number, default: null, min: 0, max: 1 },
  },
  { _id: true },
);

const invoiceSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    purchaseOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseOrder', default: null },
    documentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Document', default: null },
    invoiceNumber: { type: String, required: true, trim: true, maxlength: 80 },
    normalizedInvoiceNumber: { type: String, required: true },
    invoiceDate: { type: Date, required: true },
    paymentTerms: { type: String, default: 'Net 30', maxlength: 80 },
    supplierTaxId: { type: String, default: '', maxlength: 60 },
    currency: { type: String, enum: CURRENCIES, default: 'INR' },
    lineItems: { type: [invoiceLineSubSchema], required: true },
    subtotalMinor: { type: Number, required: true, min: 0 },
    taxMinor: { type: Number, default: 0, min: 0 },
    totalAmountMinor: { type: Number, required: true, min: 0 },
    approvalStatus: {
      type: String,
      enum: INVOICE_APPROVAL_STATUSES,
      default: 'pending_review',
    },
    duplicateOfInvoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', default: null },
    notes: { type: String, default: '', maxlength: 1000 },
    approvedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approvedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'invoices' },
);

invoiceSchema.index(
  { organizationId: 1, supplierId: 1, normalizedInvoiceNumber: 1 },
  { unique: true },
);
invoiceSchema.index({ organizationId: 1, invoiceDate: -1 });
invoiceSchema.index({ organizationId: 1, approvalStatus: 1 });

export const Invoice = mongoose.model('Invoice', invoiceSchema);
