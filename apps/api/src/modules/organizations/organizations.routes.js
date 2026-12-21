import express from 'express';
import bcrypt from 'bcryptjs';
import {
  inviteMemberSchema,
  objectIdSchema,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  updateMemberSchema,
  updateOrganizationSchema,
} from '@supplysense/contracts';
import { normalizeEmail } from '@supplysense/utils';
import { env } from '../../config/env.js';
import { withTransaction } from '../../database/connection.js';
import { Organization, OrganizationMember, PasswordResetToken, User } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { queueTransactionalEmail } from '../../services/notification.service.js';
import { badRequest, conflict, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { generateOpaqueToken, sha256Hex } from '../../utils/tokens.js';

const router = express.Router();

router.use(authenticate);

router.get(
  '/current',
  requirePermission(PERMISSIONS.ORG_READ),
  asyncHandler(async (req, res) => {
    const org = await Organization.findById(req.tenant.organizationId).lean();
    if (!org) throw notFound('Organization not found');
    return res.json({
      organization: { ...org, id: String(org._id) },
      rolePermissions: ROLE_PERMISSIONS,
    });
  }),
);

router.patch(
  '/current',
  requirePermission(PERMISSIONS.ORG_UPDATE),
  validate(updateOrganizationSchema),
  asyncHandler(async (req, res) => {
    const org = await Organization.findById(req.tenant.organizationId);
    if (!org) throw notFound('Organization not found');

    const beforeState = {
      name: org.name,
      defaultCurrency: org.defaultCurrency,
      timezone: org.timezone,
      settings: org.settings,
    };

    if (req.body.name !== undefined) org.name = req.body.name;
    if (req.body.defaultCurrency !== undefined) org.defaultCurrency = req.body.defaultCurrency;
    if (req.body.timezone !== undefined) org.timezone = req.body.timezone;
    if (req.body.settings) {
      const currentSettings = org.settings?.toObject?.() || {};
      org.settings = {
        ...currentSettings,
        ...req.body.settings,
        riskThresholds: req.body.settings.riskThresholds
          ? {
              ...(currentSettings.riskThresholds || {}),
              ...req.body.settings.riskThresholds,
            }
          : currentSettings.riskThresholds,
      };
    }

    await org.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'organization',
      entityId: String(org._id),
      action: 'organization_updated',
      beforeState,
      afterState: {
        name: org.name,
        defaultCurrency: org.defaultCurrency,
        timezone: org.timezone,
        settings: org.settings,
      },
      correlationId: req.correlationId,
    });

    return res.json({ organization: { ...org.toObject(), id: String(org._id) } });
  }),
);

router.get(
  '/current/members',
  requirePermission(PERMISSIONS.MEMBERS_READ),
  asyncHandler(async (req, res) => {
    const members = await OrganizationMember.find({ organizationId: req.tenant.organizationId })
      .populate('userId', 'name email status lastLoginAt')
      .sort({ createdAt: 1 })
      .lean();

    const formatted = members.map((m) => ({
      id: String(m._id),
      role: m.role,
      status: m.status,
      createdAt: m.createdAt,
      user: m.userId
        ? {
            id: String(m.userId._id),
            name: m.userId.name,
            email: m.userId.email,
            status: m.userId.status,
            lastLoginAt: m.userId.lastLoginAt,
          }
        : null,
    }));

    return res.json({ items: formatted });
  }),
);

router.post(
  '/current/members',
  requirePermission(PERMISSIONS.MEMBERS_MANAGE),
  validate(inviteMemberSchema),
  asyncHandler(async (req, res) => {
    const email = normalizeEmail(req.body.email);

    const result = await withTransaction(async (session) => {
      let user = await User.findOne({ email }).session(session);
      const isExistingUser = Boolean(user);
      let tempPasswordIssued = null;
      let setupToken = null;

      if (user && user.status !== 'active') {
        throw badRequest('Account is suspended and cannot be invited to an organization', 'USER_SUSPENDED');
      }

      if (!user) {
        const plainPassword =
          req.body.temporaryPassword || `Ss!${generateOpaqueToken(12)}`;
        if (!req.body.temporaryPassword) tempPasswordIssued = plainPassword;
        const passwordHash = await bcrypt.hash(plainPassword, 12);
        const [createdUser] = await User.create(
          [
            {
              name: req.body.name,
              email,
              passwordHash,
              status: 'active',
            },
          ],
          { session },
        );
        user = createdUser;

        if (!req.body.temporaryPassword) {
          setupToken = generateOpaqueToken(32);
          await PasswordResetToken.create(
            [
              {
                userId: user._id,
                tokenHash: sha256Hex(setupToken),
                expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
              },
            ],
            { session },
          );
        }
      }

      const existingMembership = await OrganizationMember.findOne({
        organizationId: req.tenant.organizationId,
        userId: user._id,
      }).session(session);

      if (existingMembership) {
        throw conflict('User is already a member or has a pending invitation', 'MEMBER_EXISTS');
      }

      // Existing users from other organizations must explicitly accept the invite (consent)
      const [membership] = await OrganizationMember.create(
        [
          {
            organizationId: req.tenant.organizationId,
            userId: user._id,
            role: req.body.role,
            status: isExistingUser ? 'invited' : 'active',
            invitedByUserId: req.user.id,
          },
        ],
        { session },
      );

      await recordAuditLog(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          entityType: 'organization_member',
          entityId: String(membership._id),
          action: isExistingUser ? 'member_invited' : 'member_added',
          afterState: { email, role: membership.role, status: membership.status },
          correlationId: req.correlationId,
        },
        session,
      );

      return { user, membership, isExistingUser, tempPasswordIssued, setupToken };
    });

    const org = await Organization.findById(req.tenant.organizationId).select('name').lean();
    const loginBase = String(env.frontendOrigins[0] || 'http://localhost:5173').replace(/\/$/, '');
    const setupUrl = result.setupToken
      ? `${loginBase}/reset-password?token=${encodeURIComponent(result.setupToken)}`
      : null;
    // Never persist plaintext temporary passwords inside OutboxEvent or BullMQ payloads
    await queueTransactionalEmail({
      organizationId: req.tenant.organizationId,
      emailTemplate: 'org_invite',
      to: result.user.email,
      templateData: {
        recipientName: result.isExistingUser ? 'there' : result.user.name,
        organizationName: org?.name || 'SupplySense',
        inviterName: req.user.name,
        role: result.membership.role,
        loginUrl: `${loginBase}/login`,
        ...(setupUrl ? { setupUrl } : {}),
      },
      correlationId: req.correlationId,
      requestedByUserId: req.user.id,
    }).catch(() => {});

    return res.status(201).json({
      member: {
        id: String(result.membership._id),
        role: result.membership.role,
        status: result.membership.status,
        user: {
          id: String(result.user._id),
          name: result.isExistingUser ? req.body.name : result.user.name,
          email: result.user.email,
        },
      },
      ...(result.isExistingUser
        ? { note: 'Invitation sent. The existing user must sign in and accept before gaining access.' }
        : {}),
      ...(setupUrl && !env.isProduction
        ? {
            setupUrl,
            note: 'Returned only in non-production for easy testing; the password setup email has been queued without storing any plaintext password.',
          }
        : {}),
    });
  }),
);

router.patch(
  '/current/members/:memberId',
  requirePermission(PERMISSIONS.MEMBERS_MANAGE),
  validate(updateMemberSchema),
  asyncHandler(async (req, res) => {
    const idCheck = objectIdSchema.safeParse(req.params.memberId);
    if (!idCheck.success) throw badRequest('Invalid member ID', 'INVALID_ID');

    const member = await OrganizationMember.findOne({
      _id: req.params.memberId,
      organizationId: req.tenant.organizationId,
    });
    if (!member) throw notFound('Organization member not found');

    if (String(member.userId) === req.user.id && req.body.role && req.body.role !== 'admin') {
      throw badRequest('You cannot remove your own admin role', 'CANNOT_DEMOTE_SELF');
    }
    if (String(member.userId) === req.user.id && req.body.status === 'suspended') {
      throw badRequest('You cannot suspend your own membership', 'CANNOT_SUSPEND_SELF');
    }

    const beforeState = { role: member.role, status: member.status };
    if (req.body.role !== undefined) member.role = req.body.role;
    if (req.body.status !== undefined) member.status = req.body.status;
    await member.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'organization_member',
      entityId: String(member._id),
      action: 'member_updated',
      beforeState,
      afterState: { role: member.role, status: member.status },
      correlationId: req.correlationId,
    });

    return res.json({ member: { ...member.toObject(), id: String(member._id) } });
  }),
);

export default router;
