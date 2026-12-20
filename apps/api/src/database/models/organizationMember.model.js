import mongoose from 'mongoose';
import { MEMBER_STATUSES, ROLES } from '@supplysense/contracts';

const organizationMemberSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, enum: ROLES, required: true, default: 'viewer' },
    status: { type: String, enum: MEMBER_STATUSES, default: 'active' },
    invitedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, collection: 'organizationMembers' },
);

organizationMemberSchema.index({ organizationId: 1, userId: 1 }, { unique: true });
organizationMemberSchema.index({ userId: 1, status: 1 });

export const OrganizationMember = mongoose.model('OrganizationMember', organizationMemberSchema);
