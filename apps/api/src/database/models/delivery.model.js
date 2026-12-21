import mongoose from 'mongoose';
import { DELIVERY_STATUSES } from '@supplysense/contracts';

const deliveredItemSubSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    quantityDelivered: { type: Number, required: true, min: 0 },
    qualityIssue: { type: Boolean, default: false },
    notes: { type: String, default: '', maxlength: 300 },
  },
  { _id: false },
);

const revisionItemSubSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    previousQuantity: { type: Number, required: true, min: 0 },
    quantityDelta: { type: Number, required: true },
    cumulativeQuantity: { type: Number, required: true, min: 0 },
    qualityIssue: { type: Boolean, default: false },
    notes: { type: String, default: '', maxlength: 300 },
  },
  { _id: false },
);

const deliveryRevisionSubSchema = new mongoose.Schema(
  {
    revision: { type: Number, required: true, min: 1 },
    eventType: {
      type: String,
      enum: ['initial_receipt', 'partial_addition', 'edit', 'cancelled'],
      required: true,
    },
    recordedAt: { type: Date, required: true, default: () => new Date() },
    actualDeliveryDate: { type: Date, required: true },
    deliveryStatus: { type: String, enum: DELIVERY_STATUSES, required: true },
    receivedIntoInventory: { type: Boolean, default: false },
    notes: { type: String, default: '', maxlength: 500 },
    recordedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    items: { type: [revisionItemSubSchema], default: [] },
  },
  { _id: false },
);

const deliverySchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    purchaseOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseOrder', required: true },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true },
    promisedDeliveryDate: { type: Date, required: true },
    actualDeliveryDate: { type: Date, required: true },
    delayDays: { type: Number, default: 0, min: 0 },
    graceDaysApplied: { type: Number, default: 0, min: 0 },
    isLate: { type: Boolean, default: false },
    deliveredItems: { type: [deliveredItemSubSchema], required: true },
    deliveryStatus: { type: String, enum: DELIVERY_STATUSES, required: true },
    receivedIntoInventory: { type: Boolean, default: false },
    notes: { type: String, default: '', maxlength: 500 },
    revision: { type: Number, default: 1, min: 1 },
    revisionHistory: { type: [deliveryRevisionSubSchema], default: [] },
    recordedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, collection: 'deliveries' },
);

deliverySchema.index({ organizationId: 1, supplierId: 1, actualDeliveryDate: -1 });
deliverySchema.index({ organizationId: 1, purchaseOrderId: 1 });

export const Delivery = mongoose.model('Delivery', deliverySchema);
