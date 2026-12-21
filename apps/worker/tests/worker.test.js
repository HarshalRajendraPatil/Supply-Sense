import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_QUEUE_NAMES, OUTBOX_EVENT_TYPES, QUEUES } from '@supplysense/queue';
import { computeBackoffMs, createOutboxDispatcher } from '../src/outbox/outboxDispatcher.js';
import { buildProcessorRegistry } from '../src/processors/index.js';
import { runJobLifecycle } from '../src/processors/shared.js';

function createFakeOutboxModel(initialEvents) {
  const store = initialEvents.map((e) => ({ ...e }));
  const updates = [];

  return {
    store,
    updates,
    async findOneAndUpdate(query, update) {
      const candidates = store.filter((e) => {
        if (!Array.isArray(query.$or)) return false;
        return query.$or.some((branch) => {
          if (branch.status === 'pending') {
            return e.status === 'pending' && e.nextAttemptAt <= branch.nextAttemptAt.$lte;
          }
          if (branch.status?.$exists === false) {
            return e.status === undefined && e.publishedAt === null;
          }
          if (branch.status === 'processing') {
            return e.status === 'processing' && e.lockedAt <= branch.lockedAt.$lte;
          }
          return false;
        });
      });
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => a.createdAt - b.createdAt);
      const doc = candidates[0];
      Object.assign(doc, update.$set);
      doc.attemptCount = (doc.attemptCount || 0) + (update.$inc?.attemptCount || 0);
      return doc;
    },
    async updateOne(filter, update) {
      const doc = store.find((e) => e._id === filter._id);
      if (doc) Object.assign(doc, update.$set);
      updates.push({ filter, update });
    },
  };
}

function createFakeProcessingJobModel(initialJobs = []) {
  const store = initialJobs.map((j) => ({
    ...j,
    async save() {
      this._savedCount = (this._savedCount || 0) + 1;
    },
  }));
  return {
    store,
    async findOne(filter) {
      return store.find((j) => j._id === filter._id && j.organizationId === filter.organizationId) || null;
    },
    async updateOne(filter, update) {
      const doc = store.find((j) => j._id === filter._id && j.organizationId === filter.organizationId);
      if (doc) Object.assign(doc, update.$set);
    },
  };
}

test('computeBackoffMs scales exponentially and caps at 60 seconds', () => {
  assert.equal(computeBackoffMs(1), 2000);
  assert.equal(computeBackoffMs(2), 4000);
  assert.equal(computeBackoffMs(3), 8000);
  assert.equal(computeBackoffMs(10), 60_000);
});

test('outboxDispatcher claims, enqueues, publishes, and recovers stale locks', async () => {
  const now = new Date('2026-12-20T10:00:00Z');
  const stale = new Date('2026-12-20T09:50:00Z');

  const OutboxEvent = createFakeOutboxModel([
    {
      _id: 'evt-1',
      organizationId: 'org-1',
      eventType: OUTBOX_EVENT_TYPES.FORECAST_GENERATE_REQUESTED,
      aggregateType: 'forecast_run',
      aggregateId: 'agg-1',
      status: 'pending',
      attemptCount: 0,
      maxAttempts: 3,
      nextAttemptAt: new Date('2026-12-20T09:59:00Z'),
      createdAt: new Date('2026-12-20T09:59:00Z'),
      payload: { processingJobId: 'job-1', idempotencyKey: 'fc:1' },
    },
    {
      _id: 'evt-stale',
      organizationId: 'org-1',
      eventType: OUTBOX_EVENT_TYPES.JOB_RETRY_REQUESTED,
      aggregateType: 'processing_job',
      aggregateId: 'job-2',
      status: 'processing',
      lockedAt: stale,
      lockedBy: 'dead-worker',
      attemptCount: 1,
      maxAttempts: 3,
      createdAt: new Date('2026-12-20T09:51:00Z'),
      payload: { processingJobId: 'job-2', targetQueue: QUEUES.SUPPLIER_RISK, jobType: 'supplier_metrics_refresh', idempotencyKey: 'sr-retry-1' },
    },
  ]);

  const ProcessingJob = createFakeProcessingJobModel([
    { _id: 'job-1', organizationId: 'org-1', status: 'queued' },
    { _id: 'job-2', organizationId: 'org-1', status: 'queued' },
  ]);

  const enqueuedCalls = [];
  const dispatcher = createOutboxDispatcher({
    OutboxEvent,
    ProcessingJob,
    workerId: 'worker-test',
    staleLockMs: 60_000,
    nowFn: () => now,
    enqueueFn: async (args) => {
      enqueuedCalls.push(args);
      return { queueName: args.queueName, jobId: `bull-${args.idempotencyKey}` };
    },
  });

  const results = await dispatcher.dispatchBatch();
  assert.equal(results.length, 2);
  assert.equal(enqueuedCalls[0].queueName, QUEUES.SUPPLIER_RISK);
  assert.equal(enqueuedCalls[1].queueName, QUEUES.FORECASTING);
  assert.equal(OutboxEvent.store[0].status, 'published');
  assert.equal(OutboxEvent.store[1].status, 'published');
  assert.equal(ProcessingJob.store[0].bullmqJobId, 'bull-fc:1');
  assert.equal(ProcessingJob.store[1].bullmqJobId, 'bull-sr-retry-1');
});

test('outboxDispatcher retries with backoff and dead-letters after maxAttempts', async () => {
  const now = new Date('2026-12-20T10:00:00Z');
  const OutboxEvent = createFakeOutboxModel([
    {
      _id: 'evt-fail',
      organizationId: 'org-1',
      eventType: OUTBOX_EVENT_TYPES.ANOMALY_SCAN_REQUESTED,
      aggregateType: 'scan',
      aggregateId: 'a1',
      status: 'pending',
      attemptCount: 1,
      maxAttempts: 2,
      nextAttemptAt: now,
      createdAt: now,
      payload: { processingJobId: 'job-f', idempotencyKey: 'anom-1' },
    },
  ]);
  const ProcessingJob = createFakeProcessingJobModel([
    { _id: 'job-f', organizationId: 'org-1', status: 'queued' },
  ]);

  const dispatcher = createOutboxDispatcher({
    OutboxEvent,
    ProcessingJob,
    nowFn: () => now,
    enqueueFn: async () => {
      throw new Error('Redis rediss://user:secret@host:6379 refused connection');
    },
  });

  const [res] = await dispatcher.dispatchBatch();
  assert.equal(res.status, 'dead_letter');
  assert.equal(OutboxEvent.store[0].status, 'dead_letter');
  assert.ok(!OutboxEvent.store[0].lastError.includes('secret'), 'Redis password must be redacted');
  assert.equal(ProcessingJob.store[0].status, 'failed');
  assert.equal(ProcessingJob.store[0].errorCode, 'OUTBOX_DISPATCH_EXHAUSTED');
});

test('runJobLifecycle skips cancelled, retries transient errors, and dead-letters with redacted logs', async () => {
  const auditEvents = [];
  const ProcessingJob = createFakeProcessingJobModel([
    { _id: 'j-cancel', organizationId: 'org-1', status: 'cancelled' },
    { _id: 'j-retry', organizationId: 'org-1', status: 'queued' },
    { _id: 'j-done', organizationId: 'org-1', status: 'completed' },
  ]);

  const skip = await runJobLifecycle({
    bullmqJob: { id: 'b1', queueName: QUEUES.FORECASTING, attemptsMade: 0, opts: { attempts: 3 }, data: { organizationId: 'org-1', processingJobId: 'j-cancel' } },
    ProcessingJob,
    recordAuditLog: async (e) => auditEvents.push(e),
    handler: async () => { throw new Error('Should not run'); },
  });
  assert.equal(skip.skipped, true);

  const skipDone = await runJobLifecycle({
    bullmqJob: { id: 'b1-done', queueName: QUEUES.FORECASTING, attemptsMade: 0, opts: { attempts: 3 }, data: { organizationId: 'org-1', processingJobId: 'j-done' } },
    ProcessingJob,
    recordAuditLog: async (e) => auditEvents.push(e),
    handler: async () => { throw new Error('Should not re-run completed job'); },
  });
  assert.equal(skipDone.skipped, true);
  assert.equal(skipDone.reason, 'completed');

  // Attempt 1 of 2 -> retries cleanly
  const updates = [];
  await assert.rejects(
    runJobLifecycle({
      bullmqJob: { id: 'b2', queueName: QUEUES.SUPPLIER_RISK, attemptsMade: 0, opts: { attempts: 2 }, data: { organizationId: 'org-1', processingJobId: 'j-retry' } },
      ProcessingJob,
      recordAuditLog: async (e) => auditEvents.push(e),
      onJobUpdate: async (_orgId, doc) => updates.push({ status: doc.status, stage: doc.stage }),
      handler: async () => { throw new Error('Transient timeout mongodb+srv://admin:pw@cluster'); },
    }),
  );
  assert.equal(ProcessingJob.store[1].status, 'queued');
  assert.equal(ProcessingJob.store[1].stage, 'retrying');
  assert.equal(auditEvents.length, 0);
  assert.ok(updates.some((u) => u.status === 'running'));
  assert.ok(updates.some((u) => u.stage === 'retrying'));

  // Attempt 2 of 2 -> marks failed + redacts URI + emits dead-letter audit log
  await assert.rejects(
    runJobLifecycle({
      bullmqJob: { id: 'b2', queueName: QUEUES.SUPPLIER_RISK, attemptsMade: 1, opts: { attempts: 2 }, data: { organizationId: 'org-1', processingJobId: 'j-retry' } },
      ProcessingJob,
      recordAuditLog: async (e) => auditEvents.push(e),
      handler: async () => {
        const err = new Error('Fatal failure mongodb+srv://admin:pw@cluster');
        err.code = 'DB_DOWN';
        throw err;
      },
    }),
  );
  assert.equal(ProcessingJob.store[1].status, 'failed');
  assert.equal(ProcessingJob.store[1].errorCode, 'DB_DOWN');
  assert.ok(!ProcessingJob.store[1].safeMessage.includes('pw'));
  assert.equal(auditEvents[0].action, 'job_failed_dead_letter');
});

test('processor registry covers all 11 queues and runs real MERN + pending AI handlers cleanly', async () => {
  const notifications = [];
  const docRecord = {
    _id: 'doc-1',
    organizationId: 'org-1',
    storageKey: 'org-1/bill.pdf',
    processingStatus: 'uploaded',
    async save() { this._saved = true; },
  };

  const registry = buildProcessorRegistry({
    models: {
      Document: {
        findOne: (f) => {
          if (f.fileHash) {
            return { lean: async () => null };
          }
          return Promise.resolve(f._id === 'doc-1' ? docRecord : null);
        },
      },
      Supplier: {
        find: () => ({
          select: () => ({
            lean: async () => [{ _id: 'sup-1', name: 'Apex Supply' }],
          }),
        }),
      },
      Organization: {
        findById: () => ({
          select: () => ({
            lean: async () => ({ settings: { riskThresholds: { mediumMax: 0.35 } } }),
          }),
        }),
      },
    },
    services: {
      createNotification: async (n) => notifications.push(n),
      generateRuleBasedRecommendations: async () => [{ _id: 'rec-1' }, { _id: 'rec-2' }],
      recomputeSupplierMetrics: async () => ({ deliveredOrders: 5, lateDeliveryRate: 0.6 }),
    },
    storage: {
      statObject: async () => ({ exists: true, size: 1024, sha256: 'abc123' }),
    },
  });

  for (const name of ALL_QUEUE_NAMES) {
    assert.equal(typeof registry[name], 'function', `Missing handler for ${name}`);
  }

  const noopProgress = async () => {};

  const docRes = await registry[QUEUES.DOCUMENT_PROCESSING]({
    data: { organizationId: 'org-1', documentId: 'doc-1' },
    reportProgress: noopProgress,
  });
  assert.equal(docRes.status, 'awaiting_review');
  assert.equal(docRecord.processingStatus, 'awaiting_review');

  const optRes = await registry[QUEUES.PROCUREMENT_OPTIMIZATION]({
    data: { organizationId: 'org-1' },
    reportProgress: noopProgress,
  });
  assert.equal(optRes.status, 'completed');
  assert.ok(optRes.safeMessage.includes('2 rule-based'));

  const supRes = await registry[QUEUES.SUPPLIER_RISK]({
    data: { organizationId: 'org-1' },
    reportProgress: noopProgress,
  });
  assert.equal(supRes.status, 'completed');
  assert.ok(notifications.some((n) => n.type === 'supplier_risk'));

  const notifRes = await registry[QUEUES.NOTIFICATIONS]({
    data: { organizationId: 'org-1', type: 'system', title: 'Hello', message: 'World' },
    reportProgress: noopProgress,
  });
  assert.equal(notifRes.status, 'completed');

  const fcRes = await registry[QUEUES.FORECASTING]({
    data: { organizationId: 'org-1' },
    reportProgress: noopProgress,
  });
  assert.equal(fcRes.status, 'awaiting_review');
  assert.equal(fcRes.stage, 'pending_ai_phase');
});

test('notifications processor sends transactional emails and respects alert opt-in preferences', async () => {
  const sentEmails = [];
  const emailService = {
    driver: 'smtp',
    async sendTemplateEmail(args) {
      sentEmails.push(args);
      return { driver: 'smtp', messageId: 'm1', accepted: [args.to] };
    },
  };

  const fakeMembers = [
    { userId: { status: 'active', name: 'Opted In', email: 'yes@org.test', notificationPreferences: { email: true, lowStock: true } } },
    { userId: { status: 'active', name: 'Email Off', email: 'no-email@org.test', notificationPreferences: { email: false, lowStock: true } } },
    { userId: { status: 'active', name: 'LowStock Muted', email: 'muted@org.test', notificationPreferences: { email: true, lowStock: false } } },
    { userId: { status: 'suspended', name: 'Suspended', email: 'gone@org.test', notificationPreferences: { email: true, lowStock: true } } },
  ];

  const registry = buildProcessorRegistry({
    models: {
      Document: {},
      Supplier: {},
      Organization: {
        findById: () => ({ select: () => ({ lean: async () => ({ name: 'Acme Supply' }) }) }),
      },
      OrganizationMember: {
        find: () => ({ populate: () => ({ lean: async () => fakeMembers }) }),
      },
    },
    services: {
      createNotification: async () => ({}),
      generateRuleBasedRecommendations: async () => [],
      recomputeSupplierMetrics: async () => ({}),
    },
    storage: {},
    emailService,
    frontendOrigin: 'http://localhost:5173',
  });

  const noopProgress = async () => {};

  // 1. Password reset (transactional -> always sent)
  const resetRes = await registry[QUEUES.NOTIFICATIONS]({
    data: {
      organizationId: 'org-1',
      emailTemplate: 'password_reset',
      to: 'no-email@org.test',
      templateData: { name: 'Email Off', resetUrl: 'http://localhost:5173/reset-password?token=tok' },
    },
    reportProgress: noopProgress,
  });
  assert.equal(resetRes.stage, 'email_sent_smtp');
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].template, 'password_reset');

  // 2. Org invite (transactional -> always sent)
  const invRes = await registry[QUEUES.NOTIFICATIONS]({
    data: {
      organizationId: 'org-1',
      emailTemplate: 'org_invite',
      to: 'new@org.test',
      templateData: { recipientName: 'New Hire', organizationName: 'Acme Supply', role: 'viewer', loginUrl: 'http://localhost:5173/login' },
    },
    reportProgress: noopProgress,
  });
  assert.equal(invRes.stage, 'email_sent_smtp');
  assert.equal(sentEmails[1].template, 'org_invite');

  // 3. Critical stock alert fan-out (only `yes@org.test` should receive it!)
  const alertRes = await registry[QUEUES.NOTIFICATIONS]({
    data: {
      organizationId: 'org-1',
      emailTemplate: 'alert',
      createInApp: false,
      type: 'critical_stock',
      severity: 'critical',
      title: 'CRITICAL STOCK: SEN-01',
      message: 'Only 2 units remaining',
      link: '/inventory?sku=SEN-01',
    },
    reportProgress: noopProgress,
  });
  assert.equal(alertRes.status, 'completed');
  assert.match(alertRes.safeMessage, /1\/1 alert email/);
  assert.equal(sentEmails.length, 3);
  assert.equal(sentEmails[2].to, 'yes@org.test');
  assert.equal(sentEmails[2].data.actionUrl, 'http://localhost:5173/inventory?sku=SEN-01');
});

test('document processor picks adapter via getStorageForDriver (supports mixed local + s3 docs)', async () => {
  const usedDrivers = [];
  const makeDoc = (id, storageDriver, storageKey) => ({
    _id: id,
    organizationId: 'org-1',
    storageDriver,
    storageKey,
    processingStatus: 'uploaded',
    async save() { this._saved = true; },
  });
  const docs = {
    'doc-s3': makeDoc('doc-s3', 's3', 'org-1/s3-bill.pdf'),
    'doc-local': makeDoc('doc-local', 'local', 'org-1/local-bill.pdf'),
  };

  const registry = buildProcessorRegistry({
    models: {
      Document: {
        findOne: (f) => {
          if (f.fileHash) return { lean: async () => null };
          return Promise.resolve(docs[f._id] || null);
        },
      },
      Supplier: {},
      Organization: {},
    },
    services: {
      createNotification: async () => ({}),
      generateRuleBasedRecommendations: async () => [],
      recomputeSupplierMetrics: async () => ({}),
    },
    storage: {},
    getStorageForDriver: (driver) => ({
      async statObject(key) {
        usedDrivers.push({ driver, key });
        return { exists: true, size: 512, sha256: `hash-${driver}` };
      },
    }),
  });

  const noop = async () => {};
  await registry[QUEUES.DOCUMENT_PROCESSING]({
    data: { organizationId: 'org-1', documentId: 'doc-s3' },
    reportProgress: noop,
  });
  await registry[QUEUES.DOCUMENT_PROCESSING]({
    data: { organizationId: 'org-1', documentId: 'doc-local' },
    reportProgress: noop,
  });

  assert.deepEqual(usedDrivers, [
    { driver: 's3', key: 'org-1/s3-bill.pdf' },
    { driver: 'local', key: 'org-1/local-bill.pdf' },
  ]);
  assert.equal(docs['doc-s3'].fileHash, 'hash-s3');
  assert.equal(docs['doc-local'].fileHash, 'hash-local');
});
