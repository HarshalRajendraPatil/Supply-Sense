import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  FRONTEND_ORIGIN: z.string().default('http://localhost:5173'),
  API_PUBLIC_URL: z.string().default('http://localhost:4000'),
  MONGODB_URI: z.string().min(1).optional(),
  MONGODB_DB_NAME: z.string().default('supplysense'),
  REDIS_URL: z.string().min(1).optional(),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  DASHBOARD_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(3600).default(45),
  EMAIL_DRIVER: z.enum(['console', 'smtp']).optional(),
  SMTP_HOST: z.string().min(1).optional(),
  JWT_ACCESS_SECRET: z
    .string()
    .min(16, 'JWT_ACCESS_SECRET must be at least 16 characters')
    .default('dev-only-access-secret-change-in-production-please'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('./storage'),
  STORAGE_SIGNING_SECRET: z
    .string()
    .min(16)
    .default('dev-only-storage-signing-secret-change-in-prod'),
  S3_BUCKET: z.string().trim().min(1).optional(),
  S3_REGION: z.string().trim().min(1).optional(),
  S3_ENDPOINT: z.string().trim().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  S3_PRESIGN_EXPIRES_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().int().min(1).max(100).default(15),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ALLOW_DEV_RESET_TOKEN_RESPONSE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  LATE_DELIVERY_GRACE_DAYS: z.coerce.number().int().min(0).max(30).default(0),
  AI_SERVICE_URL: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().url().optional(),
  ),
  AI_SERVICE_TOKEN: z.string().optional().default(''),
  AI_OCR_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  AI_OCR_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(60000),
  AI_MATCHING_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  AI_MATCHING_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Environment validation failed');
}

const data = parsed.data;

if (data.NODE_ENV === 'production') {
  const isWorker = process.env.SUPPLYSENSE_SERVICE === 'worker';
  if (!isWorker && data.JWT_ACCESS_SECRET.startsWith('dev-only-')) {
    throw new Error('JWT_ACCESS_SECRET must be set to a strong secret in production');
  }
  if (!isWorker && data.STORAGE_SIGNING_SECRET.startsWith('dev-only-')) {
    throw new Error('STORAGE_SIGNING_SECRET must be set to a strong secret in production');
  }
  if (!data.MONGODB_URI) {
    throw new Error('MONGODB_URI is required in production');
  }
}

if (data.STORAGE_DRIVER === 's3') {
  const missingS3 = [
    !data.S3_BUCKET && 'S3_BUCKET',
    !data.S3_ACCESS_KEY_ID && 'S3_ACCESS_KEY_ID',
    !data.S3_SECRET_ACCESS_KEY && 'S3_SECRET_ACCESS_KEY',
  ].filter(Boolean);
  if (missingS3.length > 0) {
    throw new Error(`STORAGE_DRIVER=s3 requires environment variables: ${missingS3.join(', ')}`);
  }
}

export const env = Object.freeze({
  ...data,
  isProduction: data.NODE_ENV === 'production',
  isTest: data.NODE_ENV === 'test',
  queueConfigured: Boolean(data.REDIS_URL),
  aiOcrConfigured: Boolean(data.AI_OCR_ENABLED && data.AI_SERVICE_URL),
  aiMatchingConfigured: Boolean(data.AI_SERVICE_URL && (data.AI_MATCHING_ENABLED ?? data.AI_OCR_ENABLED)),
  storageConfigured:
    data.STORAGE_DRIVER === 'local' ||
    Boolean(data.S3_BUCKET && data.S3_ACCESS_KEY_ID && data.S3_SECRET_ACCESS_KEY),
  s3Config: Object.freeze({
    bucket: data.S3_BUCKET,
    region: data.S3_REGION,
    endpoint: data.S3_ENDPOINT,
    accessKeyId: data.S3_ACCESS_KEY_ID,
    secretAccessKey: data.S3_SECRET_ACCESS_KEY,
    forcePathStyle: data.S3_FORCE_PATH_STYLE,
    presignExpiresSeconds: data.S3_PRESIGN_EXPIRES_SECONDS,
  }),
  cookieSecure: data.NODE_ENV === 'production' ? true : Boolean(data.COOKIE_SECURE),
  maxUploadBytes: data.MAX_UPLOAD_SIZE_MB * 1024 * 1024,
  frontendOrigins: data.FRONTEND_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean),
  allowDevResetToken:
    ['development', 'test'].includes(data.NODE_ENV) && (data.ALLOW_DEV_RESET_TOKEN_RESPONSE ?? true),
});
