import pino from 'pino';

export function createWorkerLogger(level = process.env.LOG_LEVEL || 'info') {
  return pino({
    level,
    base: { service: 'supplysense-worker', env: process.env.NODE_ENV || 'development' },
    redact: {
      paths: [
        'REDIS_URL',
        'MONGODB_URI',
        'SMTP_PASS',
        'S3_ACCESS_KEY_ID',
        'S3_SECRET_ACCESS_KEY',
        '*.accessKeyId',
        '*.secretAccessKey',
        '*.password',
        '*.pass',
        '*.token',
        '*.secret',
        'password',
        'redisUrl',
      ],
      censor: '[REDACTED]',
    },
  });
}
