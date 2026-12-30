import mongoose from 'mongoose';
import { CURRENCIES, ENTITY_STATUSES, PRODUCT_UNITS } from '@supplysense/contracts';

const productSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    sku: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    canonicalName: { type: String, required: true, trim: true, maxlength: 200 },
    category: { type: String, default: 'General', trim: true, maxlength: 100 },
    brand: { type: String, default: '', trim: true, maxlength: 100 },
    modelNumber: { type: String, default: '', trim: true, maxlength: 100 },
    description: { type: String, default: '', trim: true, maxlength: 1000 },
    specifications: { type: mongoose.Schema.Types.Mixed, default: {} },
    baseUnit: { type: String, enum: PRODUCT_UNITS, default: 'unit' },
    defaultReorderPoint: { type: Number, default: 0, min: 0 },
    defaultSafetyStock: { type: Number, default: 0, min: 0 },
    defaultMaxStock: { type: Number, default: null, min: 0 },
    standardCostMinor: { type: Number, default: 0, min: 0 },
    currency: { type: String, enum: CURRENCIES, default: 'INR' },
    /** Optional L2-normalized vector embedding populated by Python `all-MiniLM-L6-v2` service */
    embedding: { type: [Number], default: undefined, select: false },
    embeddingModel: { type: String, default: null },
    embeddingUpdatedAt: { type: Date, default: null },
    mergedIntoProductId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    status: { type: String, enum: ENTITY_STATUSES, default: 'active' },
  },
  { timestamps: true, collection: 'products' },
);

productSchema.index({ organizationId: 1, sku: 1 }, { unique: true });
productSchema.index({ organizationId: 1, status: 1, category: 1 });
productSchema.index({ organizationId: 1, canonicalName: 'text', sku: 'text', brand: 'text' });

export const Product = mongoose.model('Product', productSchema);
