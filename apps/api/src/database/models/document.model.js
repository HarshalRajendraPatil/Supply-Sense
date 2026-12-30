import mongoose from 'mongoose';
import {
  CURRENCIES,
  DOCUMENT_PROCESSING_STATUSES,
  DOCUMENT_TYPES,
  PRODUCT_UNITS,
} from '@supplysense/contracts';

const ocrBboxSchema = new mongoose.Schema(
  {
    x0: { type: Number, required: true },
    y0: { type: Number, required: true },
    x1: { type: Number, required: true },
    y1: { type: Number, required: true },
    normX0: { type: Number, required: true },
    normY0: { type: Number, required: true },
    normX1: { type: Number, required: true },
    normY1: { type: Number, required: true },
  },
  { _id: false },
);

const ocrLineSchema = new mongoose.Schema(
  {
    lineIndex: { type: Number, required: true },
    page: { type: Number, required: true },
    text: { type: String, default: '' },
    bbox: { type: ocrBboxSchema, required: true },
    confidence: { type: Number, default: 0 },
    avgFontSize: { type: Number, default: null },
    regionType: { type: String, default: 'unknown' },
  },
  { _id: false },
);

const ocrRegionSchema = new mongoose.Schema(
  {
    regionId: { type: String, required: true },
    regionType: { type: String, default: 'unknown' },
    page: { type: Number, required: true },
    bbox: { type: ocrBboxSchema, required: true },
    lineIndices: { type: [Number], default: [] },
    text: { type: String, default: '' },
    confidence: { type: Number, default: 0 },
  },
  { _id: false },
);

const ocrTableSchema = new mongoose.Schema(
  {
    tableId: { type: String, required: true },
    page: { type: Number, required: true },
    sheetName: { type: String, default: null },
    headers: { type: [String], default: [] },
    rows: { type: [[String]], default: [] },
    bbox: { type: ocrBboxSchema, default: null },
    confidence: { type: Number, default: 0 },
    extractionMethod: { type: String, default: 'geometry_column_clustering' },
  },
  { _id: false },
);

const ocrKvSchema = new mongoose.Schema(
  {
    key: { type: String, default: '' },
    value: { type: String, default: '' },
    page: { type: Number, required: true },
    regionType: { type: String, default: 'metadata' },
    bbox: { type: ocrBboxSchema, default: null },
    confidence: { type: Number, default: 0 },
  },
  { _id: false },
);

const ocrSecurityFlagSchema = new mongoose.Schema(
  {
    code: { type: String, required: true },
    severity: { type: String, enum: ['info', 'warning'], default: 'warning' },
    page: { type: Number, default: null },
    message: { type: String, default: '' },
    excerpt: { type: String, default: '' },
  },
  { _id: false },
);

const ocrPageSchema = new mongoose.Schema(
  {
    page: { type: Number, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    method: { type: String, required: true },
    engineUsed: { type: String, default: '' },
    skewAngleDeg: { type: Number, default: 0 },
    preprocessingApplied: { type: [String], default: [] },
    imageCoverageRatio: { type: Number, default: 0 },
    rawText: { type: String, default: '' },
    avgConfidence: { type: Number, default: 0 },
    needsReview: { type: Boolean, default: false },
    lines: { type: [ocrLineSchema], default: [] },
    regions: { type: [ocrRegionSchema], default: [] },
    processingMs: { type: Number, default: 0 },
  },
  { _id: false },
);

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
    extractedSku: { type: String, default: '' },
    matchMethod: { type: String, default: '' },
    matchConfidence: { type: Number, default: null, min: 0, max: 1 },
    semanticSimilarity: { type: Number, default: null, min: 0, max: 1 },
    conflictReason: { type: String, default: '' },
    candidates: { type: [mongoose.Schema.Types.Mixed], default: [] },
  },
  { _id: false },
);

const extractionIssueSchema = new mongoose.Schema(
  {
    code: { type: String, required: true },
    severity: { type: String, enum: ['info', 'warning'], default: 'warning' },
    field: { type: String, default: '' },
    message: { type: String, default: '' },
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
      supplierCode: { type: String, default: '' },
      poReference: { type: String, default: '' },
      warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', default: null },
      purchaseOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseOrder', default: null },
      invoiceNumber: { type: String, default: '' },
      invoiceDate: { type: String, default: '' },
      dueDate: { type: String, default: '' },
      promisedDeliveryDate: { type: String, default: '' },
      validUntil: { type: String, default: '' },
      leadTimeDays: { type: Number, default: null },
      paymentTerms: { type: String, default: '' },
      supplierTaxId: { type: String, default: '' },
      currency: { type: String, enum: CURRENCIES, default: 'INR' },
      subtotalMinor: { type: Number, default: null },
      discountMinor: { type: Number, default: null },
      taxMinor: { type: Number, default: null },
      totalAmountMinor: { type: Number, default: null },
      avgConfidence: { type: Number, default: null, min: 0, max: 1 },
      needsReview: { type: Boolean, default: false },
      fieldMeta: { type: mongoose.Schema.Types.Mixed, default: {} },
      validationIssues: { type: [extractionIssueSchema], default: [] },
      supplierMatch: { type: mongoose.Schema.Types.Mixed, default: null },
      poMatch: { type: mongoose.Schema.Types.Mixed, default: null },
      autoFilledAt: { type: Date, default: null },
      lineItems: { type: [extractedLineSchema], default: [] },
      notes: { type: String, default: '' },
      reviewedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      reviewedAt: { type: Date, default: null },
    },
    ocr: {
      status: {
        type: String,
        enum: ['none', 'completed', 'needs_review', 'unavailable', 'failed'],
        default: 'none',
      },
      schemaVersion: { type: String, default: '1.0.0' },
      engineSummary: { type: mongoose.Schema.Types.Mixed, default: {} },
      pageCount: { type: Number, default: 0 },
      avgConfidence: { type: Number, default: null },
      needsReview: { type: Boolean, default: false },
      reviewReasons: { type: [String], default: [] },
      untrustedContent: { type: Boolean, default: true },
      securityFlags: { type: [ocrSecurityFlagSchema], default: [] },
      rawText: { type: String, default: '' },
      pages: { type: [ocrPageSchema], default: [] },
      tables: { type: [ocrTableSchema], default: [] },
      keyValuePairs: { type: [ocrKvSchema], default: [] },
      totalProcessingMs: { type: Number, default: 0 },
      processedAt: { type: Date, default: null },
      errorCode: { type: String, default: null },
      errorMessage: { type: String, default: null },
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
