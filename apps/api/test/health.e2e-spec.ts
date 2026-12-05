import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';

describe('HealthController (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL =
      'postgresql://supplysense:pass@localhost:5432/supplysense?schema=public';
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.S3_ENDPOINT = 'http://localhost:9000';
    process.env.S3_BUCKET_DOCUMENTS = 'supplysense-documents';
    process.env.S3_ACCESS_KEY = 'supplysense';
    process.env.S3_SECRET_KEY = 'supplysense_minio_secret';
    process.env.AI_SERVICE_URL = 'http://localhost:8000';
    process.env.AI_SERVICE_TOKEN = 'test-internal-service-token';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health returns ok and attaches correlation id', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    expect(response.body).toMatchObject({
      status: 'ok',
      service: 'supplysense-api',
      environment: 'test',
    });
    expect(response.headers['x-correlation-id']).toBeDefined();
  });

  it('GET /api/v1/health/ready returns ready', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(response.body.status).toBe('ready');
  });
});
