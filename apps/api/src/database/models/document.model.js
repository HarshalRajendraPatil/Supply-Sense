import mongoose from 'mongoose';
import {
  CURRENCIES,
  DOCUMENT_PROCESSING_STATUSES,
  DOCUMENT_TYPES,
  PRODUCT_UNITS,
} from '@supplysense/contracts';

const extractedLineSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    quantity: { type: Number, required: true, min: 0.001 },
    unit: { type: String, enum: PRODUCT_UNITS, default: 'unit' },
    unitPriceMinor: { type: Number, required: true, min: 0 },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    taxPercent: { type: Number, default: 0, min: 0, max: 100 },
    confidence: { type: Number, default: null, min: 0, max: 1 },
  },
  { _id: false },
);

const documentSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', default: null },
    documentType: { type: String, enum: DOCUMENT_TYPES, required: true },
    originalFileName: { type: String, required: true, maxlength: 240 },
    storageDriver: { type: String, default: 'local' },
    storageKey: { type: String, required: true },
    fileHash: { type: String, default: null },
    mimeType: { type: String, required: true },
    fileSize: { type: Number, required: true, min: 1 },
    processingStatus: {
      type: String,
      enum: DOCUMENT_PROCESSING_STATUSES,
      default: 'uploaded',
    },
    isDuplicate: { type: Boolean, default: false },
    duplicateOfDocumentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Document', default: null },
    extraction: {
      source: { type: String, enum: ['manual', 'ocr_nlp', 'none'], default: 'none' },
      supplierName: { type: String, default: '' },
      warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', default: null },
      purchaseOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseOrder', default: null },
      invoiceNumber: { type: String, default: '' },
      invoiceDate: { type: String, default: '' },
      promisedDeliveryDate: { type: String, default: '' },
      validUntil: { type: String, default: '' },
      leadTimeDays: { type: Number, default: null },
      paymentTerms: { type: String, default: '' },
      supplierTaxId: { type: String, default: '' },
      currency: { type: String, enum: CURRENCIES, default: 'INR' },
      lineItems: { type: [extractedLineSchema], default: [] },
      notes: { type: String, default: '' },
      reviewedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      reviewedAt: { type: Date, default: null },
    },
    approvedInvoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', default: null },
    approvedPurchaseOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseOrder', default: null },
    approvedQuotationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quotation', default: null },
    approvedDeliveryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Delivery', default: null },
    lastErrorCode: { type: String, default: null },
    uploadedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    uploadCompletedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'documents' },
);

documentSchema.index({ organizationId: 1, fileHash: 1 }, { sparse: true });
documentSchema.index({ organizationId: 1, processingStatus: 1, createdAt: -1 });

export const Document = mongoose.model('Document', documentSchema);
