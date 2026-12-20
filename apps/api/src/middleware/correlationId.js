import crypto from 'node:crypto';

/**
 * Attaches a request correlation ID (reuses valid incoming X-Correlation-Id header).
 */
export function correlationId(req, res, next) {
  const incoming = req.headers['x-correlation-id'];
  const valid =
    typeof incoming === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(incoming) ? incoming : null;
  const id = valid || crypto.randomUUID();
  req.correlationId = id;
  res.setHeader('X-Correlation-Id', id);
  next();
}
