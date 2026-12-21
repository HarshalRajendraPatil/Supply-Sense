import mongoose from 'mongoose';
import { CURRENCIES, PO_STATUSES, PRODUCT_UNITS } from '@supplysense/contracts';

const lineItemSubSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    quantity: { type: Number, required: true, min: 0.001 },
    receivedQuantity: { type: Number, default: 0, min: 0 },
    unit: { type: String, enum: PRODUCT_UNITS, default: 'unit' },
    unitPriceMinor: { type: Number, required: true, min: 0 },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    taxPercent: { type: Number, default: 0, min: 0, max: 100 },
    lineTotalMinor: { type: Number, required: true, min: 0 },
  },
  { _id: true },
);

const purchaseOrderSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true },
    orderNumber: { type: String, required: true, trim: true, maxlength: 80 },
    normalizedOrderNumber: { type: String, required: true },
    orderDate: { type: Date, default: () => new Date() },
    promisedDeliveryDate: { type: Date, required: true },
    status: { type: String, enum: PO_STATUSES, default: 'draft' },
    currency: { type: String, enum: CURRENCIES, default: 'INR' },
    lineItems: { type: [lineItemSubSchema], required: true },
    subtotalMinor: { type: Number, required: true, min: 0 },
    taxMinor: { type: Number, default: 0, min: 0 },
    totalAmountMinor: { type: Number, required: true, min: 0 },
    notes: { type: String, default: '', maxlength: 1000 },
    sourceRecommendationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProcurementRecommendation',
      default: null,
    },
    createdByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    isArchived: { type: Boolean, default: false },
    archivedAt: { type: Date, default: null },
    archivedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, collection: 'purchaseOrders' },
);

purchaseOrderSchema.index(
  { organizationId: 1, normalizedOrderNumber: 1 },
  { unique: true },
);
purchaseOrderSchema.index({ organizationId: 1, supplierId: 1, orderDate: -1 });
purchaseOrderSchema.index({ organizationId: 1, status: 1, promisedDeliveryDate: 1 });
purchaseOrderSchema.index({ organizationId: 1, isArchived: 1, orderDate: -1 });

export const PurchaseOrder = mongoose.model('PurchaseOrder', purchaseOrderSchema);
