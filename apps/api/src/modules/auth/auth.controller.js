import { getRefreshCookieOptions, REFRESH_COOKIE_NAME } from '../../utils/tokens.js';
import {
  createPasswordResetRequest,
  getCurrentSessionProfile,
  loginWithPassword,
  registerOrganization,
  resetUserPassword,
  revokeRefreshToken,
  rotateRefreshToken,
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
      res.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/v1/auth' });
    }
    throw err;
  }
}

export async function logout(req, res) {
  await revokeRefreshToken(req.cookies?.[REFRESH_COOKIE_NAME]);
  res.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/v1/auth' });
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
