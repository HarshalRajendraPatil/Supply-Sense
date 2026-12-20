import mongoose from 'mongoose';
import { USER_STATUSES } from '@supplysense/contracts';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: true, select: false },
    status: { type: String, enum: USER_STATUSES, default: 'active' },
    notificationPreferences: {
      lowStock: { type: Boolean, default: true },
      priceAnomaly: { type: Boolean, default: true },
      supplierRisk: { type: Boolean, default: true },
      documentEvents: { type: Boolean, default: true },
      recommendations: { type: Boolean, default: true },
      inApp: { type: Boolean, default: true },
      email: { type: Boolean, default: false },
    },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'users' },
);

export const User = mongoose.model('User', userSchema);
