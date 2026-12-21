import { getRefreshCookieOptions, REFRESH_COOKIE_NAME } from '../../utils/tokens.js';
import {
  createPasswordResetRequest,
  getCurrentSessionProfile,
  listUserMemberships,
  loginWithPassword,
  registerOrganization,
  resetUserPassword,
  respondToInvitation,
  revokeRefreshToken,
  rotateRefreshToken,
  switchOrganization as switchOrgService,
} from './auth.service.js';

function requestMeta(req) {
  return {
    correlationId: req.correlationId,
    userAgent: req.headers['user-agent'] || '',
    ipAddress: req.ip || '',
  };
}

export async function register(req, res) {
  const { rawRefreshToken, payload } = await registerOrganization({
    ...req.body,
    meta: requestMeta(req),
  });
  res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, getRefreshCookieOptions());
  return res.status(201).json(payload);
}

export async function login(req, res) {
  const { rawRefreshToken, payload } = await loginWithPassword({
    ...req.body,
    meta: requestMeta(req),
  });
  res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, getRefreshCookieOptions());
  return res.json(payload);
}

export async function refresh(req, res) {
  try {
    const { rawRefreshToken, payload } = await rotateRefreshToken({
      rawRefreshToken: req.cookies?.[REFRESH_COOKIE_NAME],
      meta: requestMeta(req),
    });
    res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, getRefreshCookieOptions());
    return res.json(payload);
  } catch (err) {
    if (err.clearRefreshCookie) {
      const { maxAge: _maxAge, ...clearOpts } = getRefreshCookieOptions();
      res.clearCookie(REFRESH_COOKIE_NAME, clearOpts);
    }
    throw err;
  }
}

export async function logout(req, res) {
  await revokeRefreshToken(req.cookies?.[REFRESH_COOKIE_NAME]);
  const { maxAge: _maxAge, ...clearOpts } = getRefreshCookieOptions();
  res.clearCookie(REFRESH_COOKIE_NAME, clearOpts);
  return res.json({ message: 'Logged out successfully' });
}

export async function me(req, res) {
  const profile = await getCurrentSessionProfile({
    user: req.user,
    organizationId: req.tenant.organizationId,
    role: req.tenant.role,
  });
  return res.json(profile);
}

export async function forgotPassword(req, res) {
  const result = await createPasswordResetRequest(req.body.email);
  return res.json(result);
}

export async function resetPassword(req, res) {
  const result = await resetUserPassword(req.body);
  return res.json(result);
}

export async function listOrganizations(req, res) {
  const memberships = await listUserMemberships(req.user.id);
  return res.json({ items: memberships });
}

export async function switchOrganization(req, res) {
  const { rawRefreshToken, payload } = await switchOrgService({
    userId: req.user.id,
    organizationId: req.body.organizationId,
    rawRefreshToken: req.cookies?.[REFRESH_COOKIE_NAME],
    meta: requestMeta(req),
  });
  res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, getRefreshCookieOptions());
  return res.json(payload);
}

export async function acceptInvitation(req, res) {
  const result = await respondToInvitation({
    userId: req.user.id,
    memberId: req.params.memberId,
    accept: true,
  });
  return res.json(result);
}

export async function declineInvitation(req, res) {
  const result = await respondToInvitation({
    userId: req.user.id,
    memberId: req.params.memberId,
    accept: false,
  });
  return res.json(result);
}
