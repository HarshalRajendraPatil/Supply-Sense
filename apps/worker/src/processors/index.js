import { QUEUES } from '@supplysense/queue';
import { createDocumentProcessor } from './handlers/document.processor.js';
import {
  createProcurementOptimizationProcessor,
  createSupplierRiskProcessor,
} from './handlers/procurement.processor.js';
import {
  createDataImportProcessor,
  createNotificationsProcessor,
} from './handlers/operations.processor.js';
import { createPendingAiProcessors } from './handlers/aiPending.processor.js';

/**
 * Builds the complete handler registry for all 11 SupplySense BullMQ queues.
 */
export function buildProcessorRegistry({
  models,
  services,
  storage,
  getStorageForDriver = null,
  aiClient = null,
  emailService = null,
  frontendOrigin = 'http://localhost:5173',
  logger = null,
}) {
  const aiPending = createPendingAiProcessors();

  return Object.freeze({
    [QUEUES.DOCUMENT_PROCESSING]: createDocumentProcessor({
      Document: models.Document,
      catalogModels: {
        Supplier: models.Supplier,
        Product: models.Product,
        SupplierProduct: models.SupplierProduct,
        PurchaseOrder: models.PurchaseOrder,
        Warehouse: models.Warehouse,
        Organization: models.Organization,
      },
      storage,
      getStorageForDriver,
      aiClient,
      createNotification: services.createNotification,
      logger,
    }),
    [QUEUES.PRODUCT_MATCHING]: aiPending.productMatching,
    [QUEUES.FORECASTING]: aiPending.forecasting,
    [QUEUES.PRICE_ANOMALY_DETECTION]: aiPending.priceAnomalyDetection,
    [QUEUES.SUPPLIER_RISK]: createSupplierRiskProcessor({
      Supplier: models.Supplier,
      Organization: models.Organization,
      recomputeSupplierMetrics: services.recomputeSupplierMetrics,
      createNotification: services.createNotification,
    }),
    [QUEUES.PROCUREMENT_OPTIMIZATION]: createProcurementOptimizationProcessor({
      generateRuleBasedRecommendations: services.generateRuleBasedRecommendations,
      createNotification: services.createNotification,
    }),
    [QUEUES.LLM_REPORT_GENERATION]: aiPending.llmReportGeneration,
    [QUEUES.NOTIFICATIONS]: createNotificationsProcessor({
      createNotification: services.createNotification,
      emailService,
      OrganizationMember: models.OrganizationMember || null,
      Organization: models.Organization || null,
      frontendOrigin,
      logger,
    }),
    [QUEUES.DATA_IMPORT]: createDataImportProcessor(),
    [QUEUES.SIMULATION]: aiPending.simulation,
    [QUEUES.MODEL_MONITORING]: aiPending.modelMonitoring,
  });
}
