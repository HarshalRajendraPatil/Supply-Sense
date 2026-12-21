import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getPermissionsForRole } from '@supplysense/contracts';
import { normalizeEmail } from '@supplysense/utils';
import { env } from '../../config/env.js';
import { withTransaction } from '../../database/connection.js';
import {
  Organization,
  OrganizationMember,
  PasswordResetToken,
  RefreshToken,
  User,
  Warehouse,
} from '../../database/models/index.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { queueTransactionalEmail } from '../../services/notification.service.js';
import { badRequest, conflict, unauthorized } from '../../utils/AppError.js';
import { toPublicOrganization, toPublicUser } from '../../utils/serialize.js';
import {
  generateOpaqueToken,
  sha256Hex,
  signAccessToken,
} from '../../utils/tokens.js';

function formatAuthPayload({ accessToken, user, org, role }) {
  return {
    ...(accessToken ? { accessToken } : {}),
    user: toPublicUser(user),
    organization: toPublicOrganization(org),
    role,
    permissions: getPermissionsForRole(role),
  };
}

export async function createSessionTokens({
  user,
  organizationId,
  role,
  familyId = null,
  userAgent = '',
  ipAddress = '',
}) {
  const accessToken = signAccessToken({
    userId: String(user._id),
    organizationId: String(organizationId),
    role,
    email: user.email,
  });

  const rawRefreshToken = generateOpaqueToken(48);
  const refreshHash = sha256Hex(rawRefreshToken);
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  await RefreshToken.create({
    userId: user._id,
    organizationId,
    familyId: familyId || crypto.randomUUID(),
    tokenHash: refreshHash,
    expiresAt,
    userAgent: String(userAgent).slice(0, 240),
    ipAddress: String(ipAddress).slice(0, 80),
  });

  return { accessToken, rawRefreshToken, refreshHash };
}

export async function registerOrganization({
  name,
  email: rawEmail,
  password,
  organizationName,
  defaultCurrency,
  timezone,
  meta = {},
}) {
  const email = normalizeEmail(rawEmail);
  const existing = await User.findOne({ email }).lean();
  if (existing) {
    throw conflict('An account with this email already exists', 'EMAIL_EXISTS');
  }

  const passwordHash = await bcrypt.hash(password, 12);

  const { user, org, membership } = await withTransaction(async (session) => {
    const [createdOrg] = await Organization.create(
      [{ name: organizationName, defaultCurrency, timezone }],
      { session },
    );

    const [createdUser] = await User.create(
      [{ name, email, passwordHash, status: 'active', lastLoginAt: new Date() }],
      { session },
    );

    const [createdMember] = await OrganizationMember.create(
      [{ organizationId: createdOrg._id, userId: createdUser._id, role: 'admin', status: 'active' }],
      { session },
    );

    await Warehouse.create(
      [
        {
          organizationId: createdOrg._id,
          name: 'Main Warehouse',
          code: 'MAIN-01',
          location: 'Primary Facility',
          isDefault: true,
        },
      ],
      { session },
    );

    await recordAuditLog(
      {
        organizationId: createdOrg._id,
        userId: createdUser._id,
        entityType: 'organization',
        entityId: String(createdOrg._id),
        action: 'organization_registered',
        afterState: { name: createdOrg.name, defaultCurrency: createdOrg.defaultCurrency },
        correlationId: meta.correlationId || '',
      },
      session,
    );

    return { user: createdUser, org: createdOrg, membership: createdMember };
  });

  const tokens = await createSessionTokens({
    user,
    organizationId: org._id,
    role: membership.role,
    userAgent: meta.userAgent,
    ipAddress: meta.ipAddress,
  });

  return {
    rawRefreshToken: tokens.rawRefreshToken,
    payload: formatAuthPayload({
      accessToken: tokens.accessToken,
      user,
      org,
      role: membership.role,
    }),
  };
}

export async function loginWithPassword({ email: rawEmail, password, meta = {} }) {
  const email = normalizeEmail(rawEmail);
  const user = await User.findOne({ email }).select('+passwordHash');
  if (!user || user.status !== 'active') {
    throw unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const passwordMatches = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatches) {
    throw unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const membership = await OrganizationMember.findOne({ userId: user._id, status: 'active' })
    .sort({ createdAt: 1 })
    .lean();
  if (!membership) {
    throw unauthorized('No active organization membership found', 'NO_MEMBERSHIP');
  }

  const org = await Organization.findById(membership.organizationId).lean();
  if (!org) {
    throw unauthorized('Organization not found', 'NO_ORGANIZATION');
  }

  user.lastLoginAt = new Date();
  await user.save();

  const tokens = await createSessionTokens({
    user,
    organizationId: org._id,
    role: membership.role,
    userAgent: meta.userAgent,
    ipAddress: meta.ipAddress,
  });

  return {
    rawRefreshToken: tokens.rawRefreshToken,
    payload: formatAuthPayload({
      accessToken: tokens.accessToken,
      user,
      org,
      role: membership.role,
    }),
  };
}

export async function rotateRefreshToken({ rawRefreshToken, meta = {} }) {
  if (!rawRefreshToken) {
    throw unauthorized('Refresh token missing', 'MISSING_REFRESH_TOKEN');
  }

  const tokenHash = sha256Hex(rawRefreshToken);
  const existing = await RefreshToken.findOne({ tokenHash }).lean();
  if (!existing) {
    throw unauthorized('Invalid refresh token', 'INVALID_REFRESH_TOKEN');
  }

  // Atomic rotation prevents concurrent refresh TOCTOU races
  const stored = await RefreshToken.findOneAndUpdate(
    { tokenHash, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { new: false },
  );

  // Reuse detection: revoke entire family if a previously rotated token is replayed.
  if (!stored) {
    await RefreshToken.updateMany(
      { familyId: existing.familyId, revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );
    const err = unauthorized('Refresh token reuse detected. Please log in again.', 'TOKEN_REUSED');
    err.clearRefreshCookie = true;
    throw err;
  }

  if (stored.expiresAt.getTime() < Date.now()) {
    const err = unauthorized('Refresh token expired', 'REFRESH_EXPIRED');
    err.clearRefreshCookie = true;
    throw err;
  }

  const [user, membership, org] = await Promise.all([
    User.findById(stored.userId).lean(),
    OrganizationMember.findOne({
      userId: stored.userId,
      organizationId: stored.organizationId,
      status: 'active',
    }).lean(),
    Organization.findById(stored.organizationId).lean(),
  ]);

  if (!user || user.status !== 'active' || !membership || !org) {
    const err = unauthorized('Account or organization membership is no longer active', 'INVALID_SESSION');
    err.clearRefreshCookie = true;
    throw err;
  }

  const nextTokens = await createSessionTokens({
    user,
    organizationId: org._id,
    role: membership.role,
    familyId: stored.familyId,
    userAgent: meta.userAgent,
    ipAddress: meta.ipAddress,
  });

  await RefreshToken.updateOne(
    { _id: stored._id },
    { $set: { replacedByHash: nextTokens.refreshHash } },
  );

  return {
    rawRefreshToken: nextTokens.rawRefreshToken,
    payload: formatAuthPayload({
      accessToken: nextTokens.accessToken,
      user,
      org,
      role: membership.role,
    }),
  };
}

export async function revokeRefreshToken(rawRefreshToken) {
  if (!rawRefreshToken) return;
  await RefreshToken.updateOne(
    { tokenHash: sha256Hex(rawRefreshToken), revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

export async function listUserMemberships(userId) {
  const memberships = await OrganizationMember.find({
    userId,
    status: { $in: ['active', 'invited'] },
  })
    .populate('organizationId', 'name defaultCurrency timezone isDemoSynthetic')
    .sort({ createdAt: 1 })
    .lean();

  return memberships
    .filter((m) => m.organizationId)
    .map((m) => ({
      memberId: String(m._id),
      organizationId: String(m.organizationId._id),
      name: m.organizationId.name,
      defaultCurrency: m.organizationId.defaultCurrency,
      timezone: m.organizationId.timezone,
      role: m.role,
      status: m.status,
    }));
}

export async function switchOrganization({ userId, organizationId, rawRefreshToken, meta = {} }) {
  const [user, membership, org] = await Promise.all([
    User.findById(userId).lean(),
    OrganizationMember.findOne({
      userId,
      organizationId,
      status: 'active',
    }).lean(),
    Organization.findById(organizationId).lean(),
  ]);

  if (!user || user.status !== 'active') {
    throw unauthorized('Account is not active', 'INVALID_SESSION');
  }
  if (!membership || !org) {
    throw badRequest('You do not have an active membership in that organization', 'NO_MEMBERSHIP');
  }

  if (rawRefreshToken) {
    await RefreshToken.updateOne(
      { tokenHash: sha256Hex(rawRefreshToken), revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );
  }

  const tokens = await createSessionTokens({
    user,
    organizationId: org._id,
    role: membership.role,
    userAgent: meta.userAgent,
    ipAddress: meta.ipAddress,
  });
  const memberships = await listUserMemberships(user._id);

  return {
    rawRefreshToken: tokens.rawRefreshToken,
    payload: {
      ...formatAuthPayload({
        accessToken: tokens.accessToken,
        user,
        org,
        role: membership.role,
      }),
      memberships,
    },
  };
}

export async function respondToInvitation({ userId, memberId, accept = true }) {
  const member = await OrganizationMember.findOne({
    _id: memberId,
    userId,
    status: 'invited',
  });
  if (!member) {
    throw badRequest('Pending invitation not found', 'INVITATION_NOT_FOUND');
  }

  if (accept) {
    member.status = 'active';
    await member.save();
    return {
      accepted: true,
      organizationId: String(member.organizationId),
      memberships: await listUserMemberships(userId),
    };
  }

  await OrganizationMember.deleteOne({ _id: member._id });
  return {
    accepted: false,
    organizationId: String(member.organizationId),
    memberships: await listUserMemberships(userId),
  };
}

export async function getCurrentSessionProfile({ user, organizationId, role }) {
  const [org, memberships] = await Promise.all([
    Organization.findById(organizationId).lean(),
    listUserMemberships(user.id || user._id),
  ]);
  return {
    user,
    organization: org ? toPublicOrganization(org) : null,
    role,
    permissions: getPermissionsForRole(role),
    memberships,
  };
}

export async function createPasswordResetRequest(rawEmail) {
  const email = normalizeEmail(rawEmail);
  const user = await User.findOne({ email }).lean();

  let devResetToken = null;
  if (user && user.status === 'active') {
    const rawToken = generateOpaqueToken(32);
    await PasswordResetToken.create({
      userId: user._id,
      tokenHash: sha256Hex(rawToken),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    const membership = await OrganizationMember.findOne({ userId: user._id, status: 'active' })
      .sort({ createdAt: 1 })
      .lean();
    if (membership) {
      const resetBase = String(env.frontendOrigins[0] || 'http://localhost:5173').replace(/\/$/, '');
      const resetUrl = `${resetBase}/reset-password?token=${encodeURIComponent(rawToken)}`;
      await queueTransactionalEmail({
        organizationId: membership.organizationId,
        emailTemplate: 'password_reset',
        to: user.email,
        templateData: {
          name: user.name,
          resetUrl,
          expiresMinutes: 60,
        },
        requestedByUserId: user._id,
      }).catch(() => {});
    }

    if (env.allowDevResetToken) {
      devResetToken = rawToken;
    }
  }

  return {
    message: 'If an active account matches that email, a password reset link has been queued.',
    ...(devResetToken
      ? {
          devResetToken,
          devNote:
            'Returned only in non-production for easy testing; the reset email has also been queued.',
        }
      : {}),
  };
}

export async function resetUserPassword({ token, newPassword }) {
  const tokenHash = sha256Hex(token);
  const passwordHash = await bcrypt.hash(newPassword, 12);

  await withTransaction(async (session) => {
    const resetDoc = await PasswordResetToken.findOneAndUpdate(
      { tokenHash, usedAt: null, expiresAt: { $gt: new Date() } },
      { $set: { usedAt: new Date() } },
      { session, new: true },
    );
    if (!resetDoc) {
      throw badRequest('Invalid or expired password reset token', 'INVALID_RESET_TOKEN');
    }

    const user = await User.findById(resetDoc.userId).session(session);
    if (!user || user.status !== 'active') {
      throw badRequest('Account is not active and cannot reset password', 'ACCOUNT_SUSPENDED');
    }

    user.passwordHash = passwordHash;
    await user.save({ session });
    await RefreshToken.updateMany(
      { userId: resetDoc.userId, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { session },
    );
  });

  return { message: 'Password has been reset successfully. Please sign in.' };
}
