import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  API_HOST: z.string().min(1).default('0.0.0.0'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  DATABASE_URL: z.string().url().startsWith('postgresql://'),
  REDIS_URL: z.string().url().startsWith('redis://'),

  S3_ENDPOINT: z.string().url(),
  S3_BUCKET_DOCUMENTS: z.string().min(1),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),

  AI_SERVICE_URL: z.string().url(),
  AI_SERVICE_TOKEN: z.string().min(8),
  AI_SERVICE_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(5000),
});

export type EnvConfig = z.infer<typeof envSchema>;

/**
 * Validates environment variables at NestJS startup.
 * Formats missing/invalid keys cleanly without exposing raw secret values.
 */
export function validateEnv(rawEnv: Record<string, unknown>): EnvConfig {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid environment configuration:\n - ${issues.join('\n - ')}`);
  }
  return parsed.data;
}
