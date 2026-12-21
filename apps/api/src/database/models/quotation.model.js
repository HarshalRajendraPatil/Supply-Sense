import mongoose from 'mongoose';
import { CURRENCIES, PRODUCT_UNITS, QUOTATION_STATUSES } from '@supplysense/contracts';

const quotationLineSubSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    quantity: { type: Number, required: true, min: 0.001 },
    unit: { type: String, enum: PRODUCT_UNITS, default: 'unit' },
    unitPriceMinor: { type: Number, required: true, min: 0 },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    taxPercent: { type: Number, default: 0, min: 0, max: 100 },
    lineTotalMinor: { type: Number, required: true, min: 0 },
  },
  { _id: true },
);

const quotationSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    documentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Document', default: null },
    quotationNumber: { type: String, required: true, trim: true, maxlength: 80 },
    normalizedQuotationNumber: { type: String, required: true },
    quotationDate: { type: Date, required: true, default: () => new Date() },
    validUntil: { type: Date, default: null },
    leadTimeDays: { type: Number, default: null, min: 0 },
    paymentTerms: { type: String, default: 'Net 30', maxlength: 80 },
    currency: { type: String, enum: CURRENCIES, default: 'INR' },
    lineItems: { type: [quotationLineSubSchema], required: true },
    subtotalMinor: { type: Number, required: true, min: 0 },
    taxMinor: { type: Number, default: 0, min: 0 },
    totalAmountMinor: { type: Number, required: true, min: 0 },
    status: { type: String, enum: QUOTATION_STATUSES, default: 'active' },
    convertedPoId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseOrder', default: null },
    notes: { type: String, default: '', maxlength: 1000 },
    approvedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approvedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'quotations' },
);

quotationSchema.index(
  { organizationId: 1, supplierId: 1, normalizedQuotationNumber: 1 },
  { unique: true },
);
quotationSchema.index({ organizationId: 1, status: 1, quotationDate: -1 });

export const Quotation = mongoose.model('Quotation', quotationSchema);
