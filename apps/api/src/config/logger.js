import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.isTest ? 'silent' : env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.passwordHash',
      '*.newPassword',
      '*.currentPassword',
      '*.refreshToken',
      '*.accessToken',
      '*.token',
      '*.resetToken',
      '*.tokenHash',
      '*.accessKeyId',
      '*.secretAccessKey',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
      '*.S3_ACCESS_KEY_ID',
      '*.S3_SECRET_ACCESS_KEY',
    ],
    censor: '[REDACTED]',
  },
  base: {
    service: 'supplysense-api',
    env: env.NODE_ENV,
  },
});
