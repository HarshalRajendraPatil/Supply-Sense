import { ZodError } from 'zod';
import { StorageError } from '@supplysense/storage';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/AppError.js';

export function notFoundHandler(req, _res, next) {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404, 'ROUTE_NOT_FOUND'));
}

/**
 * Centralized Express error handler returning a uniform safe JSON envelope
 * without leaking stack traces or internal secrets (PRD Section 10.11).
 */
export function errorHandler(err, req, res, _next) {
  const correlationId = req.correlationId || '';

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
        correlationId,
      },
    });
  }

  if (err instanceof StorageError) {
    if (err.statusCode >= 500) {
      logger.error({ err, correlationId, code: err.code }, 'Object storage error');
    }
    return res.status(err.statusCode || 500).json({
      error: {
        code: err.code || 'STORAGE_ERROR',
        message: err.message,
        correlationId,
      },
    });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        correlationId,
      },
    });
  }

  if (err?.code === 11000) {
    const fields = Object.keys(err.keyPattern || {});
    return res.status(409).json({
      error: {
        code: 'DUPLICATE_KEY',
        message: `A record with this ${fields.join(', ') || 'value'} already exists`,
        correlationId,
      },
    });
  }

  if (err?.name === 'CastError') {
    return res.status(400).json({
      error: {
        code: 'INVALID_ID',
        message: 'Invalid identifier format',
        correlationId,
      },
    });
  }

  if (err?.name === 'ValidationError') {
    return res.status(400).json({
      error: {
        code: 'DB_VALIDATION_ERROR',
        message: 'Database validation failed',
        details: Object.values(err.errors || {}).map((e) => ({
          path: e.path,
          message: e.message,
        })),
        correlationId,
      },
    });
  }

  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({
      error: {
        code: 'FILE_TOO_LARGE',
        message: 'Uploaded file exceeds maximum allowed size',
        correlationId,
      },
    });
  }

  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body',
        correlationId,
      },
    });
  }

  logger.error({ err, correlationId, path: req.originalUrl }, 'Unhandled server error');

  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
      correlationId,
    },
  });
}
