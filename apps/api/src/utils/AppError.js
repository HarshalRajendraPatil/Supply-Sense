/**
 * Typed operational application error that maps cleanly to consistent JSON API responses.
 */
export class AppError extends Error {
  /**
   * @param {string} message
   * @param {number} [statusCode=500]
   * @param {string} [code='INTERNAL_ERROR']
   * @param {unknown} [details=null]
   */
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace?.(this, this.constructor);
  }
}

export const badRequest = (message, code = 'BAD_REQUEST', details = null) =>
  new AppError(message, 400, code, details);

export const unauthorized = (message = 'Authentication required', code = 'UNAUTHORIZED') =>
  new AppError(message, 401, code);

export const forbidden = (message = 'You do not have permission to perform this action', code = 'FORBIDDEN') =>
  new AppError(message, 403, code);

export const notFound = (message = 'Resource not found', code = 'NOT_FOUND') =>
  new AppError(message, 404, code);

export const conflict = (message = 'Resource conflict', code = 'CONFLICT', details = null) =>
  new AppError(message, 409, code, details);

export const serviceUnavailable = (message, code = 'SERVICE_UNAVAILABLE', details = null) =>
  new AppError(message, 503, code, details);
