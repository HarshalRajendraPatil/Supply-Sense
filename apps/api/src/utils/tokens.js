import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const REFRESH_COOKIE_NAME = 'ss_refresh_token';

/**
 * Generates a short-lived signed JWT access token.
 * @param {object} payload
 * @param {string} payload.userId
 * @param {string} payload.organizationId
 * @param {string} payload.role
 * @param {string} payload.email
 * @returns {string}
 */
export function signAccessToken({ userId, organizationId, role, email }) {
  return jwt.sign(
    {
      sub: userId,
      orgId: organizationId,
      role,
      email,
      type: 'access',
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN },
  );
}

/**
 * Verifies a JWT access token and returns its decoded claims.
 * @param {string} token
 */
export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_ACCESS_SECRET);
}

/**
 * Generates a cryptographically strong opaque token (for refresh & password reset tokens).
 * @param {number} [bytes=48]
 * @returns {string}
 */
export function generateOpaqueToken(bytes = 48) {
  return crypto.randomBytes(bytes).toString('base64url');
}

/**
 * Returns the SHA-256 hex hash of a secret token or buffer for safe DB storage/lookup.
 * @param {string|Buffer} value
 * @returns {string}
 */
export function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/**
 * Returns cookie attributes for the HttpOnly refresh token cookie.
 */
export function getRefreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: 'lax',
    path: '/api/v1/auth',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}
