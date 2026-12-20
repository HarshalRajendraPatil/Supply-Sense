import mongoose from 'mongoose';
import { MOVEMENT_TYPES } from '@supplysense/contracts';

/**
 * Append-only inventory movement ledger (PRD Section 9.2).
 */
const inventoryMovementSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    movementType: { type: String, enum: MOVEMENT_TYPES, required: true },
    quantity: { type: Number, required: true, min: 0.001 },
    resultingOnHand: { type: Number, required: true, min: 0 },
    resultingReserved: { type: Number, required: true, min: 0 },
    referenceType: {
      type: String,
      enum: ['manual', 'purchase_order', 'delivery', 'sales_order', 'transfer', 'import'],
      default: 'manual',
    },
    referenceId: { type: String, default: '' },
    idempotencyKey: { type: String, required: true },
    notes: { type: String, default: '', maxlength: 500 },
    createdByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    occurredAt: { type: Date, default: () => new Date(), index: true },
  },
  { timestamps: true, collection: 'inventoryMovements' },
);

inventoryMovementSchema.index({ organizationId: 1, idempotencyKey: 1 }, { unique: true });
inventoryMovementSchema.index({ organizationId: 1, productId: 1, occurredAt: -1 });
inventoryMovementSchema.index({ organizationId: 1, warehouseId: 1, occurredAt: -1 });

export const InventoryMovement = mongoose.model('InventoryMovement', inventoryMovementSchema);
