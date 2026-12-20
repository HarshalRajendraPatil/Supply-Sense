import mongoose from 'mongoose';
import { OrganizationMember, User } from '../database/models/index.js';
import { forbidden, unauthorized } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/tokens.js';

/**
 * Authenticates Bearer JWT access token, resolves the user's active organization membership
 * from MongoDB (never trusting client-supplied organizationId per PRD Section 13.1),
 * and attaches `req.user` and `req.tenant`.
 */
export async function authenticate(req, _res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(unauthorized('Missing or invalid Authorization header', 'MISSING_TOKEN'));
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return next(unauthorized('Missing access token', 'MISSING_TOKEN'));
    }

    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return next(unauthorized('Access token has expired', 'TOKEN_EXPIRED'));
      }
      return next(unauthorized('Invalid access token', 'INVALID_TOKEN'));
    }

    if (
      decoded.type !== 'access' ||
      !mongoose.isValidObjectId(decoded.sub) ||
      !mongoose.isValidObjectId(decoded.orgId)
    ) {
      return next(unauthorized('Invalid token claims', 'INVALID_TOKEN'));
    }

    const [user, membership] = await Promise.all([
      User.findById(decoded.sub).select('name email status notificationPreferences').lean(),
      OrganizationMember.findOne({
        userId: decoded.sub,
        organizationId: decoded.orgId,
        status: 'active',
      })
        .select('organizationId userId role status')
        .lean(),
    ]);

    if (!user || user.status !== 'active') {
      return next(unauthorized('Account is inactive or not found', 'ACCOUNT_INACTIVE'));
    }
    if (!membership) {
      return next(forbidden('Active organization membership required', 'MEMBERSHIP_REQUIRED'));
    }

    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      notificationPreferences: user.notificationPreferences,
    };
    req.tenant = {
      organizationId: String(membership.organizationId),
      role: membership.role,
      memberId: String(membership._id),
    };

    return next();
  } catch (err) {
    return next(err);
  }
}
