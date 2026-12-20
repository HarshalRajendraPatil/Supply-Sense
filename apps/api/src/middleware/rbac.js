import { hasPermission } from '@supplysense/contracts';
import { forbidden, unauthorized } from '../utils/AppError.js';

/**
 * Enforces that the authenticated user's organization role holds the required permission.
 * @param {string} permission
 */
export function requirePermission(permission) {
  return (req, _res, next) => {
    if (!req.tenant) {
      return next(unauthorized());
    }
    if (!hasPermission(req.tenant.role, permission)) {
      return next(
        forbidden(`Missing required permission: ${permission}`, 'INSUFFICIENT_PERMISSION'),
      );
    }
    return next();
  };
}

/**
 * Enforces one of the specified roles.
 * @param {string[]} roles
 */
export function requireRole(roles) {
  return (req, _res, next) => {
    if (!req.tenant) {
      return next(unauthorized());
    }
    if (!roles.includes(req.tenant.role)) {
      return next(forbidden('Your role does not allow this action', 'ROLE_FORBIDDEN'));
    }
    return next();
  };
}
