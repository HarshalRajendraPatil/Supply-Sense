import pinoHttp from 'pino-http';
import { logger } from '../config/logger.js';

function sanitizeUrl(rawUrl = '') {
  return String(rawUrl).replace(/([?&](?:token|signature|sig|x-amz-signature|x-amz-security-token)=)[^&]+/gi, '$1[REDACTED]');
}

export const requestLogger = pinoHttp({
  logger,
  genReqId: (req) => req.correlationId,
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  serializers: {
    req: (req) => ({
      id: req.id,
      method: req.method,
      url: sanitizeUrl(req.url),
    }),
    res: (res) => ({
      statusCode: res.statusCode,
    }),
  },
});
