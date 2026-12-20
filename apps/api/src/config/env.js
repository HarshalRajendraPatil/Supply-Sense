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
  STORAGE_DRIVER: z.enum(['local']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('./storage'),
  STORAGE_SIGNING_SECRET: z
    .string()
    .min(16)
    .default('dev-only-storage-signing-secret-change-in-prod'),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().int().min(1).max(100).default(15),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ALLOW_DEV_RESET_TOKEN_RESPONSE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  LATE_DELIVERY_GRACE_DAYS: z.coerce.number().int().min(0).max(30).default(0),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Environment validation failed');
}

const data = parsed.data;

if (data.NODE_ENV === 'production') {
  if (data.JWT_ACCESS_SECRET.startsWith('dev-only-')) {
    throw new Error('JWT_ACCESS_SECRET must be set to a strong secret in production');
  }
  if (data.STORAGE_SIGNING_SECRET.startsWith('dev-only-')) {
    throw new Error('STORAGE_SIGNING_SECRET must be set to a strong secret in production');
  }
  if (!data.MONGODB_URI) {
    throw new Error('MONGODB_URI is required in production');
  }
}

export const env = Object.freeze({
  ...data,
  isProduction: data.NODE_ENV === 'production',
  isTest: data.NODE_ENV === 'test',
  queueConfigured: Boolean(data.REDIS_URL),
  cookieSecure: data.NODE_ENV === 'production' ? true : Boolean(data.COOKIE_SECURE),
  maxUploadBytes: data.MAX_UPLOAD_SIZE_MB * 1024 * 1024,
  frontendOrigins: data.FRONTEND_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean),
  allowDevResetToken:
    data.NODE_ENV !== 'production' && (data.ALLOW_DEV_RESET_TOKEN_RESPONSE ?? true),
});
