import mongoose from 'mongoose';
import { CURRENCIES, PRODUCT_UNITS } from '@supplysense/contracts';

const supplierProductSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    supplierProductName: { type: String, required: true, trim: true, maxlength: 200 },
    supplierProductCode: { type: String, default: '', trim: true, maxlength: 80 },
    packQuantity: { type: Number, default: 1, min: 0.001 },
    quotedUnit: { type: String, enum: PRODUCT_UNITS, default: 'unit' },
    lastKnownPriceMinor: { type: Number, required: true, min: 0 },
    normalizedUnitPriceMinor: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: CURRENCIES, default: 'INR' },
    moq: { type: Number, default: 1, min: 1 },
    leadTimeDays: { type: Number, default: 7, min: 0 },
    maxSupplyCapacity: { type: Number, default: null },
    isPreferred: { type: Boolean, default: false },
  },
  { timestamps: true, collection: 'supplierProducts' },
);

supplierProductSchema.index({ organizationId: 1, supplierId: 1, productId: 1 }, { unique: true });
supplierProductSchema.index({ organizationId: 1, productId: 1 });

export const SupplierProduct = mongoose.model('SupplierProduct', supplierProductSchema);
