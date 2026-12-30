import express from 'express';
import mongoose from 'mongoose';
import { resolveEmailDriver } from '@supplysense/email';
import { env } from '../config/env.js';
import { invalidateDashboardOnWrite } from '../middleware/cacheInvalidation.js';

import authRoutes from '../modules/auth/auth.routes.js';
import organizationsRoutes from '../modules/organizations/organizations.routes.js';
import usersRoutes from '../modules/users/users.routes.js';
import warehousesRoutes from '../modules/warehouses/warehouses.routes.js';
import productsRoutes from '../modules/products/products.routes.js';
import suppliersRoutes from '../modules/suppliers/suppliers.routes.js';
import inventoryRoutes from '../modules/inventory/inventory.routes.js';
import purchaseOrdersRoutes from '../modules/procurement/purchaseOrders.routes.js';
import quotationsRoutes from '../modules/procurement/quotations.routes.js';
import invoicesRoutes from '../modules/procurement/invoices.routes.js';
import deliveriesRoutes from '../modules/procurement/deliveries.routes.js';
import recommendationsRoutes from '../modules/procurement/recommendations.routes.js';
import simulationsRoutes from '../modules/procurement/simulations.routes.js';
import documentsRoutes from '../modules/documents/documents.routes.js';
import dashboardRoutes from '../modules/dashboard/dashboard.routes.js';
import forecastsRoutes, { forecastModelsRouter } from '../modules/forecasts/forecasts.routes.js';
import anomaliesRoutes from '../modules/anomalies/anomalies.routes.js';
import assistantRoutes from '../modules/assistant/assistant.routes.js';
import notificationsRoutes from '../modules/notifications/notifications.routes.js';
import auditRoutes from '../modules/audit/audit.routes.js';
import jobsRoutes from '../modules/jobs/jobs.routes.js';

/**
 * Central API v1 route table.
 * Each domain module follows: routes -> controller -> service -> Mongoose models.
 */
export function createV1Router() {
  const v1 = express.Router();

  v1.get('/health', (_req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    const pendingSubsystems = [
      ...(env.queueConfigured ? [] : ['bullmq_redis']),
      ...(env.STORAGE_DRIVER === 's3' ? [] : ['s3_minio_storage']),
      ...(env.aiOcrConfigured || env.aiMatchingConfigured ? [] : ['python_ai_services']),
    ];
    return res.status(dbReady ? 200 : 503).json({
      status: dbReady ? 'ok' : 'degraded',
      service: 'supplysense-api',
      phase: env.aiMatchingConfigured && env.aiOcrConfigured
        ? 'phase_c_chunk3_matching_ready'
        : env.aiOcrConfigured
          ? 'phase_c_document_ocr_ready'
          : env.queueConfigured
            ? 'phase_b_queue_ready'
            : 'mern_foundation',
      database: dbReady ? 'connected' : 'disconnected',
      queue: env.queueConfigured ? 'configured' : 'not_configured',
      cache: env.queueConfigured && env.DASHBOARD_CACHE_TTL_SECONDS > 0 ? 'configured' : 'disabled',
      storage: env.STORAGE_DRIVER,
      storageConfigured: env.storageConfigured,
      aiOcr: env.aiOcrConfigured ? 'configured' : 'not_configured',
      aiMatching: env.aiMatchingConfigured ? 'configured' : 'not_configured',
      email: resolveEmailDriver(env),
      pendingSubsystems,
      timestamp: new Date().toISOString(),
    });
  });

  // Identity & tenancy
  v1.use('/auth', authRoutes);
  v1.use('/organizations', organizationsRoutes);
  v1.use('/users', usersRoutes);

  // Core catalog & operations (writes invalidate tenant dashboard cache)
  v1.use('/warehouses', invalidateDashboardOnWrite, warehousesRoutes);
  v1.use('/products', invalidateDashboardOnWrite, productsRoutes);
  v1.use('/suppliers', invalidateDashboardOnWrite, suppliersRoutes);
  v1.use('/inventory', invalidateDashboardOnWrite, inventoryRoutes);

  // Procurement lifecycle (writes invalidate tenant dashboard cache)
  v1.use('/purchase-orders', invalidateDashboardOnWrite, purchaseOrdersRoutes);
  v1.use('/quotations', invalidateDashboardOnWrite, quotationsRoutes);
  v1.use('/invoices', invalidateDashboardOnWrite, invoicesRoutes);
  v1.use('/deliveries', invalidateDashboardOnWrite, deliveriesRoutes);
  v1.use('/recommendations', invalidateDashboardOnWrite, recommendationsRoutes);
  v1.use('/simulations', simulationsRoutes);
  v1.use('/documents', invalidateDashboardOnWrite, documentsRoutes);

  // Analytics, notifications & system
  v1.use('/dashboard', dashboardRoutes);
  v1.use('/notifications', notificationsRoutes);
  v1.use('/audit', auditRoutes);
  v1.use('/jobs', invalidateDashboardOnWrite, jobsRoutes);

  // AI/ML endpoints (persisted schemas ready; Python FastAPI services plug in later)
  v1.use('/forecasts', forecastsRoutes);
  v1.use('/models/forecasting', forecastModelsRouter);
  v1.use('/anomalies', invalidateDashboardOnWrite, anomaliesRoutes);
  v1.use('/assistant', assistantRoutes);

  return v1;
}
