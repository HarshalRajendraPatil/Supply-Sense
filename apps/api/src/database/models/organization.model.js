import mongoose from 'mongoose';
import { CURRENCIES } from '@supplysense/contracts';

const organizationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    defaultCurrency: { type: String, enum: CURRENCIES, default: 'INR' },
    timezone: { type: String, default: 'Asia/Kolkata' },
    settings: {
      lateDeliveryGraceDays: { type: Number, default: 0, min: 0, max: 30 },
      monthlyBudgetMinor: { type: Number, default: null },
      defaultSafetyStockDays: { type: Number, default: 7, min: 0, max: 180 },
      riskThresholds: {
        lowMax: { type: Number, default: 0.2 },
        mediumMax: { type: Number, default: 0.5 },
      },
    },
    isDemoSynthetic: { type: Boolean, default: false },
  },
  { timestamps: true, collection: 'organizations' },
);

export const Organization = mongoose.model('Organization', organizationSchema);
