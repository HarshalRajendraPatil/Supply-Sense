import http from 'node:http';
import { Worker } from 'bullmq';
import { createEmailService, resolveEmailDriver } from '@supplysense/email';
import {
  ALL_QUEUE_NAMES,
  buildDashboardCacheKey,
  closeAllQueues,
  createRedisConnection,
  DEFAULT_QUEUE_CONCURRENCY,
  enqueueQueueJob,
  publishJobEvent,
  sanitizeRedisUrlForLog,
} from '@supplysense/queue';
import { loadWorkerEnv } from './config/env.js';
import { createWorkerLogger } from './config/logger.js';
import { createOutboxDispatcher } from './outbox/outboxDispatcher.js';
import { buildProcessorRegistry } from './processors/index.js';
import { runJobLifecycle } from './processors/shared.js';

async function bootstrap() {
  const env = loadWorkerEnv();
  const logger = createWorkerLogger(env.LOG_LEVEL);

  // Import API DB/models/services after env loading so dotenv values are present
  process.env.SUPPLYSENSE_SERVICE = 'worker';
  const [{ connectDatabase, disconnectDatabase }, models, { recordAuditLog }, { createNotification }, { getStorageAdapter, getStorageAdapterForDriver, closeStorageAdapters }, { buildAiClientFromEnv }, { generateRuleBasedRecommendations }, { recomputeSupplierMetrics }] =
    await Promise.all([
      import('@supplysense/api/db'),
      import('@supplysense/api/models'),
      import('@supplysense/api/services/audit'),
      import('@supplysense/api/services/notification'),
      import('@supplysense/api/services/storage'),
      import('@supplysense/api/services/aiClient'),
      import('@supplysense/api/services/procurement'),
      import('@supplysense/api/services/suppliers'),
    ]);

  const dbConnection = await connectDatabase(env.MONGODB_URI, env.MONGODB_DB_NAME);

  const producerConnection = createRedisConnection(env.REDIS_URL, {
    logger,
    name: 'outbox-producer',
  });

  const emailDriver = resolveEmailDriver(env);
  const emailService = createEmailService({
    driver: emailDriver,
    fromAddress: env.EMAIL_FROM,
    smtpConfig: {
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
    logger,
  });
  logger.info(
    { driver: emailService.driver, host: emailDriver === 'smtp' ? env.SMTP_HOST : undefined },
    'Email delivery service initialized',
  );

  const aiClient = buildAiClientFromEnv(env, logger);
  logger.info(
    {
      aiOcrEnabled: aiClient.isEnabled(),
      aiMatchingEnabled: aiClient.isMatchingEnabled(),
      aiServiceUrl: env.AI_SERVICE_URL || null,
    },
    'AI client initialized (OCR + Product Matching)',
  );

  const registry = buildProcessorRegistry({
    models,
    services: {
      createNotification,
      generateRuleBasedRecommendations,
      recomputeSupplierMetrics,
    },
    storage: getStorageAdapter(),
    getStorageForDriver: getStorageAdapterForDriver,
    aiClient,
    emailService,
    frontendOrigin: env.FRONTEND_ORIGIN,
    logger,
  });

  const onJobUpdate = async (organizationId, jobDoc) => {
    await publishJobEvent({ redis: producerConnection, organizationId, job: jobDoc, logger });
    if (['completed', 'failed', 'awaiting_review', 'cancelled'].includes(jobDoc?.status)) {
      await producerConnection.del(buildDashboardCacheKey(organizationId)).catch(() => {});
    }
  };

  const workers = [];
  const workerConnections = [];

  for (const queueName of ALL_QUEUE_NAMES) {
    const connection = createRedisConnection(env.REDIS_URL, {
      logger,
      name: `worker-${queueName}`,
    });
    workerConnections.push(connection);

    const concurrency = env.WORKER_CONCURRENCY || DEFAULT_QUEUE_CONCURRENCY[queueName] || 1;
    const worker = new Worker(
      queueName,
      (bullmqJob) =>
        runJobLifecycle({
          bullmqJob,
          ProcessingJob: models.ProcessingJob,
          recordAuditLog,
          onJobUpdate,
          logger,
          handler: registry[queueName],
        }),
      { connection, concurrency },
    );

    worker.on('failed', (job, err) => {
      logger.warn(
        {
          queueName,
          jobId: job?.id,
          attemptsMade: job?.attemptsMade,
          message: err?.message,
        },
        'BullMQ job attempt failed',
      );
    });

    worker.on('error', (err) => {
      logger.warn({ queueName, message: err?.message }, 'BullMQ worker error');
    });

    workers.push(worker);
  }

  const outboxDispatcher = createOutboxDispatcher({
    OutboxEvent: models.OutboxEvent,
    ProcessingJob: models.ProcessingJob,
    enqueueFn: (args) => enqueueQueueJob({ ...args, connection: producerConnection }),
    onJobUpdate,
    logger,
    workerId: env.WORKER_ID,
    pollIntervalMs: env.OUTBOX_POLL_INTERVAL_MS,
    batchSize: env.OUTBOX_BATCH_SIZE,
    staleLockMs: env.OUTBOX_STALE_LOCK_MS,
    maxAttempts: env.OUTBOX_MAX_ATTEMPTS,
  });

  outboxDispatcher.start();

  let healthServer = null;
  if (env.WORKER_HEALTH_PORT > 0) {
    healthServer = http.createServer((_req, res) => {
      const mongoReady = dbConnection?.readyState === 1;
      const redisReady = producerConnection.status === 'ready';
      const healthy = mongoReady && redisReady;
      res.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: healthy ? 'ok' : 'degraded',
          workerId: env.WORKER_ID,
          queues: ALL_QUEUE_NAMES.length,
          mongoReady,
          redisReady,
        }),
      );
    });
    healthServer.listen(env.WORKER_HEALTH_PORT, () => {
      logger.info({ port: env.WORKER_HEALTH_PORT }, 'Worker health endpoint listening');
    });
  }

  logger.info(
    {
      workerId: env.WORKER_ID,
      redis: sanitizeRedisUrlForLog(env.REDIS_URL),
      queueCount: workers.length,
      pollIntervalMs: env.OUTBOX_POLL_INTERVAL_MS,
    },
    'SupplySense BullMQ worker ready',
  );

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Worker graceful shutdown initiated');

    const forceTimer = setTimeout(() => process.exit(1), 15_000);
    forceTimer.unref();

    try {
      await outboxDispatcher.stop();
      await Promise.allSettled(workers.map((w) => w.close()));
      await closeAllQueues();
      await emailService.close().catch(() => {});
      await closeStorageAdapters().catch(() => {});
      await Promise.allSettled(workerConnections.map((c) => c.quit()));
      await producerConnection.quit().catch(() => {});
      if (healthServer) await new Promise((r) => healthServer.close(r));
      await disconnectDatabase();
      logger.info('Worker shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error({ err: err?.message }, 'Error during worker shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('Fatal worker startup error:', err?.message || err);
  process.exit(1);
});
