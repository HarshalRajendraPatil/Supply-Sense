/**
 * Shared factory for Phase C (Python FastAPI AI/ML) queues.
 * These handlers prove the full Redis -> BullMQ -> Worker -> MongoDB lifecycle
 * end-to-end while honestly reporting `pending_ai_phase` instead of fabricating predictions.
 */
export function createPendingAiHandler({ label, stage = 'pending_ai_phase', detail }) {
  return async function handlePendingAi({ reportProgress }) {
    await reportProgress(25, 'worker_picked_up', `${label} job picked up by BullMQ worker...`);
    await reportProgress(75, stage, detail);
    return {
      status: 'awaiting_review',
      progress: 100,
      stage,
      safeMessage: detail,
    };
  };
}

export function createPendingAiProcessors() {
  return {
    productMatching: createPendingAiHandler({
      label: 'Product Matching',
      detail: 'Processed by BullMQ worker. Semantic embeddings (all-MiniLM-L6-v2) execute once Phase C Python AI services are connected; deterministic token matching stays active in MERN.',
    }),
    forecasting: createPendingAiHandler({
      label: 'Demand Forecasting',
      detail: 'Processed by BullMQ worker. Global XGBoost quantile regression (P10/P50/P90) executes once Phase C Python AI services are connected.',
    }),
    priceAnomalyDetection: createPendingAiHandler({
      label: 'Price Anomaly Detection',
      detail: 'Processed by BullMQ worker. IsolationForest + IQR anomaly scoring executes once Phase C Python AI services are connected.',
    }),
    llmReportGeneration: createPendingAiHandler({
      label: 'LLM Report Generation',
      detail: 'Processed by BullMQ worker. Grounded executive procurement reports execute once Phase C Python LLM/RAG services are connected.',
    }),
    simulation: createPendingAiHandler({
      label: 'Policy Simulation',
      detail: 'Processed by BullMQ worker. Day-by-day no-look-ahead policy backtesting executes once Phase C Python simulation services are connected.',
    }),
    modelMonitoring: createPendingAiHandler({
      label: 'Model Monitoring',
      detail: 'Processed by BullMQ worker. Champion/challenger drift checks execute once Phase C ML models are registered.',
    }),
  };
}
