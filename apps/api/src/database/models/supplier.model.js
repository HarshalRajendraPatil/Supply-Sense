import mongoose from 'mongoose';
import { CURRENCIES, SUPPLIER_STATUSES } from '@supplysense/contracts';

const supplierSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 180 },
    code: { type: String, default: '', trim: true, uppercase: true, maxlength: 40 },
    taxId: { type: String, default: '', trim: true, maxlength: 60 },
    contactName: { type: String, default: '', trim: true, maxlength: 120 },
    email: { type: String, default: '', trim: true, lowercase: true, maxlength: 180 },
    phone: { type: String, default: '', trim: true, maxlength: 40 },
    address: { type: String, default: '', trim: true, maxlength: 300 },
    paymentTerms: { type: String, default: 'Net 30', trim: true, maxlength: 80 },
    defaultCurrency: { type: String, enum: CURRENCIES, default: 'INR' },
    quotedLeadTimeDays: { type: Number, default: 7, min: 0 },
    notes: { type: String, default: '', trim: true, maxlength: 1000 },
    status: { type: String, enum: SUPPLIER_STATUSES, default: 'active' },
  },
  { timestamps: true, collection: 'suppliers' },
);

supplierSchema.index({ organizationId: 1, name: 1 });
supplierSchema.index({ organizationId: 1, status: 1 });

export const Supplier = mongoose.model('Supplier', supplierSchema);
