import { validateEnv } from './env.schema';

const VALID_BASE_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  API_PORT: '3000',
  API_HOST: '0.0.0.0',
  CORS_ORIGIN: 'http://localhost:5173',
  LOG_LEVEL: 'info',
  DATABASE_URL: 'postgresql://supplysense:pass@localhost:5432/supplysense?schema=public',
  REDIS_URL: 'redis://localhost:6379',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET_DOCUMENTS: 'supplysense-documents',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY: 'supplysense',
  S3_SECRET_KEY: 'supplysense_minio_secret',
  S3_FORCE_PATH_STYLE: 'true',
  AI_SERVICE_URL: 'http://localhost:8000',
  AI_SERVICE_TOKEN: 'test-internal-service-token',
  AI_SERVICE_TIMEOUT_MS: '5000',
};

describe('validateEnv', () => {
  it('accepts a valid environment configuration', () => {
    const result = validateEnv(VALID_BASE_ENV);
    expect(result.API_PORT).toBe(3000);
    expect(result.S3_FORCE_PATH_STYLE).toBe(true);
    expect(result.AI_SERVICE_TIMEOUT_MS).toBe(5000);
  });

  it('rejects missing required variables with descriptive field errors', () => {
    const { AI_SERVICE_TOKEN: _omitted, ...incomplete } = VALID_BASE_ENV;
    void _omitted;
    expect(() => validateEnv(incomplete)).toThrow('AI_SERVICE_TOKEN');
  });

  it('rejects invalid DATABASE_URL scheme', () => {
    expect(() =>
      validateEnv({
        ...VALID_BASE_ENV,
        DATABASE_URL: 'mysql://localhost:3306/supplysense',
      }),
    ).toThrow('DATABASE_URL');
  });
});
