/**
 * Canonical BullMQ queue registry for SupplySense background processing.
 * Keeping queue names and routing metadata here ensures API producers,
 * outbox dispatchers, and worker processors never drift out of sync.
 */
export const QUEUES = Object.freeze({
  DOCUMENT_PROCESSING: 'document-processing',
  PRODUCT_MATCHING: 'product-matching',
  FORECASTING: 'forecasting',
  PRICE_ANOMALY_DETECTION: 'price-anomaly-detection',
  SUPPLIER_RISK: 'supplier-risk',
  PROCUREMENT_OPTIMIZATION: 'procurement-optimization',
  LLM_REPORT_GENERATION: 'llm-report-generation',
  NOTIFICATIONS: 'notifications',
  DATA_IMPORT: 'data-import',
  SIMULATION: 'simulation',
  MODEL_MONITORING: 'model-monitoring',
});

/** Flat list of all 11 canonical queue names for iteration and validation. */
export const ALL_QUEUE_NAMES = Object.freeze(Object.values(QUEUES));

/** Claim/delivery lifecycle states for MongoDB `outboxEvents` records. */
export const OUTBOX_STATUSES = Object.freeze([
  'pending',
  'processing',
  'published',
  'dead_letter',
]);

/** Canonical event names written to the transactional outbox by API routes/services. */
export const OUTBOX_EVENT_TYPES = Object.freeze({
  DOCUMENT_UPLOAD_COMPLETED: 'document.upload.completed',
  PRODUCT_MATCH_REQUESTED: 'product.match.requested',
  FORECAST_GENERATE_REQUESTED: 'forecast.generate.requested',
  ANOMALY_SCAN_REQUESTED: 'anomaly.scan.requested',
  SUPPLIER_METRICS_REQUESTED: 'supplier.metrics.requested',
  RECOMMENDATION_GENERATE_REQUESTED: 'recommendation.generate.requested',
  REPORT_GENERATE_REQUESTED: 'report.generate.requested',
  NOTIFICATION_DISPATCH_REQUESTED: 'notification.dispatch.requested',
  DATA_IMPORT_REQUESTED: 'data.import.requested',
  SIMULATION_RUN_REQUESTED: 'simulation.run.requested',
  MODEL_MONITORING_REQUESTED: 'model.monitoring.requested',
  JOB_RETRY_REQUESTED: 'job.retry.requested',
});

/**
 * Static routing table from transactional OutboxEvent.eventType to BullMQ target.
 * `job.retry.requested` is resolved dynamically from `payload.targetQueue`.
 */
export const OUTBOX_EVENT_TO_QUEUE = Object.freeze({
  [OUTBOX_EVENT_TYPES.DOCUMENT_UPLOAD_COMPLETED]: {
    queueName: QUEUES.DOCUMENT_PROCESSING,
    jobName: 'prepare-document',
  },
  [OUTBOX_EVENT_TYPES.PRODUCT_MATCH_REQUESTED]: {
    queueName: QUEUES.PRODUCT_MATCHING,
    jobName: 'match-products',
  },
  [OUTBOX_EVENT_TYPES.FORECAST_GENERATE_REQUESTED]: {
    queueName: QUEUES.FORECASTING,
    jobName: 'generate-forecasts',
  },
  [OUTBOX_EVENT_TYPES.ANOMALY_SCAN_REQUESTED]: {
    queueName: QUEUES.PRICE_ANOMALY_DETECTION,
    jobName: 'scan-price-anomalies',
  },
  [OUTBOX_EVENT_TYPES.SUPPLIER_METRICS_REQUESTED]: {
    queueName: QUEUES.SUPPLIER_RISK,
    jobName: 'recompute-supplier-risk',
  },
  [OUTBOX_EVENT_TYPES.RECOMMENDATION_GENERATE_REQUESTED]: {
    queueName: QUEUES.PROCUREMENT_OPTIMIZATION,
    jobName: 'generate-recommendations',
  },
  [OUTBOX_EVENT_TYPES.REPORT_GENERATE_REQUESTED]: {
    queueName: QUEUES.LLM_REPORT_GENERATION,
    jobName: 'generate-report',
  },
  [OUTBOX_EVENT_TYPES.NOTIFICATION_DISPATCH_REQUESTED]: {
    queueName: QUEUES.NOTIFICATIONS,
    jobName: 'dispatch-notification',
  },
  [OUTBOX_EVENT_TYPES.DATA_IMPORT_REQUESTED]: {
    queueName: QUEUES.DATA_IMPORT,
    jobName: 'process-data-import',
  },
  [OUTBOX_EVENT_TYPES.SIMULATION_RUN_REQUESTED]: {
    queueName: QUEUES.SIMULATION,
    jobName: 'run-policy-simulation',
  },
  [OUTBOX_EVENT_TYPES.MODEL_MONITORING_REQUESTED]: {
    queueName: QUEUES.MODEL_MONITORING,
    jobName: 'run-model-monitoring',
  },
});

/** Default retry, exponential backoff, and completed/failed retention settings for BullMQ jobs. */
export const DEFAULT_JOB_OPTIONS = Object.freeze({
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 2000,
  },
  removeOnComplete: { count: 500, age: 7 * 24 * 3600 },
  removeOnFail: { count: 1000, age: 14 * 24 * 3600 },
});

/** Default per-queue worker concurrency limits (heavy ML/AI queues default to 1). */
export const DEFAULT_QUEUE_CONCURRENCY = Object.freeze({
  [QUEUES.DOCUMENT_PROCESSING]: 2,
  [QUEUES.PRODUCT_MATCHING]: 2,
  [QUEUES.FORECASTING]: 1,
  [QUEUES.PRICE_ANOMALY_DETECTION]: 1,
  [QUEUES.SUPPLIER_RISK]: 3,
  [QUEUES.PROCUREMENT_OPTIMIZATION]: 2,
  [QUEUES.LLM_REPORT_GENERATION]: 1,
  [QUEUES.NOTIFICATIONS]: 5,
  [QUEUES.DATA_IMPORT]: 2,
  [QUEUES.SIMULATION]: 1,
  [QUEUES.MODEL_MONITORING]: 1,
});
