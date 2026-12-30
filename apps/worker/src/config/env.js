import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerEnvPath = path.resolve(__dirname, '../../.env');
const rootEnvPath = path.resolve(__dirname, '../../../../.env');

// Load worker-local .env first, then root monorepo .env as fallback (never overrides shell env)
if (fs.existsSync(workerEnvPath)) dotenv.config({ path: workerEnvPath });
if (fs.existsSync(rootEnvPath)) dotenv.config({ path: rootEnvPath });

const workerEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required for @supplysense/worker'),
  MONGODB_DB_NAME: z.string().default('supplysense'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required for @supplysense/worker'),
  LOCAL_STORAGE_DIR: z.string().default(path.resolve(__dirname, '../../../api/storage')),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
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
  WORKER_ID: z.string().default(`${os.hostname()}-${process.pid}`),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).optional(),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60000).default(2000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(200).default(20),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  OUTBOX_STALE_LOCK_MS: z.coerce.number().int().min(5000).max(600000).default(60000),
  WORKER_HEALTH_PORT: z.coerce.number().int().min(0).max(65535).default(0),
  FRONTEND_ORIGIN: z.string().default('http://localhost:5173'),
  EMAIL_DRIVER: z.enum(['console', 'smtp']).optional(),
  EMAIL_FROM: z.string().default('SupplySense <noreply@supplysense.local>'),
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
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

export function loadWorkerEnv(source = process.env) {
  const parsed = workerEnvSchema.safeParse(source);
  if (!parsed.success) {
    const errors = parsed.error.flatten().fieldErrors;
    console.error('Invalid worker environment configuration:', errors);
    throw new Error('Worker environment validation failed');
  }
  if (parsed.data.STORAGE_DRIVER === 's3') {
    const missingS3 = [
      !parsed.data.S3_BUCKET && 'S3_BUCKET',
      !parsed.data.S3_ACCESS_KEY_ID && 'S3_ACCESS_KEY_ID',
      !parsed.data.S3_SECRET_ACCESS_KEY && 'S3_SECRET_ACCESS_KEY',
    ].filter(Boolean);
    if (missingS3.length > 0) {
      throw new Error(`Worker STORAGE_DRIVER=s3 requires: ${missingS3.join(', ')}`);
    }
  }
  return Object.freeze({
    ...parsed.data,
    aiOcrConfigured: Boolean(parsed.data.AI_OCR_ENABLED && parsed.data.AI_SERVICE_URL),
    aiMatchingConfigured: Boolean(
      parsed.data.AI_SERVICE_URL && (parsed.data.AI_MATCHING_ENABLED ?? parsed.data.AI_OCR_ENABLED),
    ),
    isProduction: parsed.data.NODE_ENV === 'production',
    isTest: parsed.data.NODE_ENV === 'test',
  });
}
