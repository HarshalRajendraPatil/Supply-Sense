import { invalidateDashboardCache } from '../services/cache.service.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Invalidates the authenticated tenant's short-lived dashboard cache after any
 * successful mutating request completes. Runs asynchronously on `finish` so
 * writes never wait on Redis or fail because of cache errors.
 */
export function invalidateDashboardOnWrite(req, res, next) {
  if (!MUTATING_METHODS.has(req.method)) return next();

  res.on('finish', () => {
    if (res.statusCode < 400 && req.tenant?.organizationId) {
      invalidateDashboardCache(req.tenant.organizationId).catch(() => {});
    }
  });

  return next();
}
