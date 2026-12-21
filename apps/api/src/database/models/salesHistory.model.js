import mongoose from 'mongoose';
import { AVAILABILITY_STATUSES } from '@supplysense/contracts';

const salesHistorySchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    date: { type: Date, required: true },
    quantitySold: { type: Number, required: true, min: 0 },
    availabilityStatus: { type: String, enum: AVAILABILITY_STATUSES, default: 'available' },
    sourceReference: { type: String, default: 'manual', maxlength: 120 },
    inventoryDeducted: { type: Boolean, default: false },
    lastDeductedQuantity: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, collection: 'salesHistory' },
);

salesHistorySchema.index(
  { organizationId: 1, warehouseId: 1, productId: 1, date: 1, sourceReference: 1 },
  { unique: true },
);
salesHistorySchema.index({ organizationId: 1, productId: 1, date: -1 });
salesHistorySchema.index({ organizationId: 1, date: -1 });

export const SalesHistory = mongoose.model('SalesHistory', salesHistorySchema);
