import { badRequest } from '../utils/AppError.js';
import { assertObjectId } from '../utils/tenantGuards.js';

/**
 * Express middleware ensuring a named route parameter is a valid MongoDB ObjectId.
 * @param {string} [paramName='id']
 * @param {string} [label]
 */
export function validateObjectIdParam(paramName = 'id', label = 'resource') {
  return (req, _res, next) => {
    try {
      assertObjectId(req.params[paramName], label);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Checks recursively for MongoDB operator keys ($...) or dotted keys in plain objects
 * to mitigate NoSQL injection (PRD Section 17.5).
 * @param {unknown} value
 * @returns {boolean}
 */
function hasUnsafeKey(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some(hasUnsafeKey);
  }
  for (const key of Object.keys(value)) {
    if (key.startsWith('$') || key.includes('.')) return true;
    if (hasUnsafeKey(value[key])) return true;
  }
  return false;
}

/**
 * Rejects request payloads containing MongoDB operator keys.
 */
export function sanitizeRequest(req, _res, next) {
  if (hasUnsafeKey(req.body) || hasUnsafeKey(req.query) || hasUnsafeKey(req.params)) {
    return next(badRequest('Request contains disallowed characters in keys', 'UNSAFE_INPUT'));
  }
  return next();
}

/**
 * Validates `req.body`, `req.query`, or `req.params` using a shared Zod schema.
 * @param {import('zod').ZodTypeAny} schema
 * @param {'body'|'query'|'params'} [target='body']
 */
export function validate(schema, target = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[target]);
    if (!result.success) {
      const issues = result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      return next(badRequest('Validation failed', 'VALIDATION_ERROR', issues));
    }
    req[target] = result.data;
    return next();
  };
}
