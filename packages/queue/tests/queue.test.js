import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_QUEUE_NAMES,
  buildBullmqJobId,
  buildDashboardCacheKey,
  buildJobEventsChannel,
  createCacheClient,
  extractOrgIdFromJobChannel,
  OUTBOX_EVENT_TO_QUEUE,
  OUTBOX_EVENT_TYPES,
  parseRedisOptions,
  publishJobEvent,
  QUEUES,
  resolveOutboxTarget,
  sanitizeRedisUrlForLog,
  serializePublicJobEvent,
} from '../src/index.js';

test('defines all 11 canonical BullMQ queues and routes every non-retry outbox event', () => {
  assert.equal(ALL_QUEUE_NAMES.length, 11);
  assert.equal(new Set(ALL_QUEUE_NAMES).size, 11);

  for (const [key, eventType] of Object.entries(OUTBOX_EVENT_TYPES)) {
    if (key === 'JOB_RETRY_REQUESTED') continue;
    const target = OUTBOX_EVENT_TO_QUEUE[eventType];
    assert.ok(target, `Missing route for ${eventType}`);
    assert.ok(ALL_QUEUE_NAMES.includes(target.queueName), `Unknown queue ${target.queueName}`);
    assert.ok(target.jobName.length > 0);
  }
});

test('buildBullmqJobId removes forbidden colons and enforces safe characters & length', () => {
  assert.equal(buildBullmqJobId('doc:ocr:12345'), 'doc-ocr-12345');
  assert.equal(buildBullmqJobId('rec:org/123 -- retry:1'), 'rec-org-123-retry-1');
  assert.ok(buildBullmqJobId('a'.repeat(300)).length <= 180);
  assert.throws(() => buildBullmqJobId('   '), /empty idempotency key/);
});

test('resolveOutboxTarget handles static events, dynamic retries, and rejects unknowns', () => {
  assert.deepEqual(
    resolveOutboxTarget({ eventType: OUTBOX_EVENT_TYPES.DOCUMENT_UPLOAD_COMPLETED }),
    { queueName: QUEUES.DOCUMENT_PROCESSING, jobName: 'prepare-document' },
  );

  assert.deepEqual(
    resolveOutboxTarget({
      eventType: OUTBOX_EVENT_TYPES.JOB_RETRY_REQUESTED,
      payload: { targetQueue: QUEUES.FORECASTING, jobType: 'demand_forecasting' },
    }),
    { queueName: QUEUES.FORECASTING, jobName: 'retry-demand_forecasting' },
  );

  assert.throws(
    () => resolveOutboxTarget({ eventType: OUTBOX_EVENT_TYPES.JOB_RETRY_REQUESTED, payload: { targetQueue: 'nonexistent' } }),
    /Invalid retry targetQueue/,
  );

  assert.throws(
    () => resolveOutboxTarget({ eventType: 'unknown.event' }),
    /No BullMQ queue route/,
  );
});

test('parseRedisOptions supports redis:// and rediss:// TLS (Upstash / Redis Cloud)', () => {
  const plain = parseRedisOptions('redis://localhost:6380/2');
  assert.equal(plain.host, 'localhost');
  assert.equal(plain.port, 6380);
  assert.equal(plain.db, 2);
  assert.equal(plain.tls, undefined);
  assert.equal(plain.maxRetriesPerRequest, null);
  assert.equal(plain.enableReadyCheck, false);

  const tls = parseRedisOptions('rediss://default:s3cr%40t@redis.upstash.io:6379');
  assert.equal(tls.host, 'redis.upstash.io');
  assert.equal(tls.username, 'default');
  assert.equal(tls.password, 's3cr@t');
  assert.deepEqual(tls.tls, { servername: 'redis.upstash.io' });

  assert.throws(() => parseRedisOptions('http://localhost:6379'), /Unsupported REDIS_URL protocol/);
  assert.throws(() => parseRedisOptions('not-a-url'), /not a valid URL/);
});

test('sanitizeRedisUrlForLog strips username and password completely', () => {
  assert.equal(
    sanitizeRedisUrlForLog('rediss://default:super-secret-pass@db.redis.cloud:12345/0'),
    'rediss://db.redis.cloud:12345',
  );
  assert.equal(sanitizeRedisUrlForLog('bad'), '[invalid-redis-url]');
});

test('createCacheClient caches values, invalidates, and fails open on Redis errors', async () => {
  const store = new Map();
  const fakeRedis = {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async set(k, v) { store.set(k, v); return 'OK'; },
    async del(...ks) { let n = 0; for (const k of ks) if (store.delete(k)) n += 1; return n; },
  };
  const cache = createCacheClient({ redis: fakeRedis });
  const key = buildDashboardCacheKey('org-1');
  let calls = 0;

  const first = await cache.getOrComputeJson(key, 45, async () => ({ count: ++calls }));
  assert.equal(first.cacheStatus, 'MISS');
  assert.equal(first.value.count, 1);

  const second = await cache.getOrComputeJson(key, 45, async () => ({ count: ++calls }));
  assert.equal(second.cacheStatus, 'HIT');
  assert.equal(second.value.count, 1);

  await cache.del(key);
  const third = await cache.getOrComputeJson(key, 45, async () => ({ count: ++calls }));
  assert.equal(third.cacheStatus, 'MISS');
  assert.equal(third.value.count, 2);

  // Broken Redis client fails open cleanly
  const broken = createCacheClient({
    redis: {
      async get() { throw new Error('boom'); },
      async set() { throw new Error('boom'); },
      async del() { throw new Error('boom'); },
    },
  });
  const fallback = await broken.getOrComputeJson(key, 45, async () => ({ ok: true }));
  assert.equal(fallback.cacheStatus, 'MISS');
  assert.deepEqual(fallback.value, { ok: true });
});

test('job event helpers enforce tenant channel scoping and strip internal fields', async () => {
  const channel = buildJobEventsChannel('org-42');
  assert.equal(extractOrgIdFromJobChannel(channel), 'org-42');
  assert.equal(extractOrgIdFromJobChannel('other:channel'), null);

  const sanitized = serializePublicJobEvent({
    _id: 'job-1',
    jobType: 'demand_forecasting',
    stage: 'running',
    status: 'running',
    progress: 50,
    bullmqQueue: 'forecasting',
    bullmqJobId: 'internal-123',
    idempotencyKey: 'secret-key',
  });
  assert.equal(sanitized.id, 'job-1');
  assert.equal('bullmqQueue' in sanitized, false);
  assert.equal('bullmqJobId' in sanitized, false);
  assert.equal('idempotencyKey' in sanitized, false);

  const published = [];
  const ok = await publishJobEvent({
    redis: { async publish(ch, msg) { published.push({ ch, msg: JSON.parse(msg) }); } },
    organizationId: 'org-42',
    job: { _id: 'job-1', jobType: 'forecast', stage: 'running', status: 'running', progress: 50 },
  });
  assert.equal(ok, true);
  assert.equal(published[0].ch, channel);
  assert.equal(published[0].msg.progress, 50);
});
