import mongoose from 'mongoose';
import { ENTITY_STATUSES } from '@supplysense/contracts';

const warehouseSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    location: { type: String, default: '', trim: true, maxlength: 240 },
    capacityUnits: { type: Number, default: null, min: 0 },
    isDefault: { type: Boolean, default: false },
    status: { type: String, enum: ENTITY_STATUSES, default: 'active' },
  },
  { timestamps: true, collection: 'warehouses' },
);

warehouseSchema.index({ organizationId: 1, code: 1 }, { unique: true });
warehouseSchema.index({ organizationId: 1, status: 1 });

export const Warehouse = mongoose.model('Warehouse', warehouseSchema);
