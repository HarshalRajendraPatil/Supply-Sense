import mongoose from 'mongoose';

const inventoryBalanceSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    onHandQuantity: { type: Number, default: 0, min: 0 },
    reservedQuantity: { type: Number, default: 0, min: 0 },
    reorderPoint: { type: Number, default: null, min: 0 },
    safetyStock: { type: Number, default: null, min: 0 },
    maxStockLevel: { type: Number, default: null, min: 0 },
  },
  { timestamps: true, collection: 'inventoryBalances' },
);

inventoryBalanceSchema.index(
  { organizationId: 1, warehouseId: 1, productId: 1 },
  { unique: true },
);
inventoryBalanceSchema.index({ organizationId: 1, productId: 1 });

export const InventoryBalance = mongoose.model('InventoryBalance', inventoryBalanceSchema);
