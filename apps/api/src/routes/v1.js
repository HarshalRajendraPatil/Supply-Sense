import express from 'express';
import mongoose from 'mongoose';

import authRoutes from '../modules/auth/auth.routes.js';
import organizationsRoutes from '../modules/organizations/organizations.routes.js';
import usersRoutes from '../modules/users/users.routes.js';
import warehousesRoutes from '../modules/warehouses/warehouses.routes.js';
import productsRoutes from '../modules/products/products.routes.js';
import suppliersRoutes from '../modules/suppliers/suppliers.routes.js';
import inventoryRoutes from '../modules/inventory/inventory.routes.js';
import purchaseOrdersRoutes from '../modules/procurement/purchaseOrders.routes.js';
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
    return res.status(dbReady ? 200 : 503).json({
      status: dbReady ? 'ok' : 'degraded',
      service: 'supplysense-api',
      phase: 'mern_foundation',
      database: dbReady ? 'connected' : 'disconnected',
      pendingSubsystems: ['bullmq_redis', 'python_ai_services', 's3_minio_storage'],
      timestamp: new Date().toISOString(),
    });
  });

  // Identity & tenancy
  v1.use('/auth', authRoutes);
  v1.use('/organizations', organizationsRoutes);
  v1.use('/users', usersRoutes);

  // Core catalog & operations
  v1.use('/warehouses', warehousesRoutes);
  v1.use('/products', productsRoutes);
  v1.use('/suppliers', suppliersRoutes);
  v1.use('/inventory', inventoryRoutes);

  // Procurement lifecycle
  v1.use('/purchase-orders', purchaseOrdersRoutes);
  v1.use('/invoices', invoicesRoutes);
  v1.use('/deliveries', deliveriesRoutes);
  v1.use('/recommendations', recommendationsRoutes);
  v1.use('/simulations', simulationsRoutes);
  v1.use('/documents', documentsRoutes);

  // Analytics, notifications & system
  v1.use('/dashboard', dashboardRoutes);
  v1.use('/notifications', notificationsRoutes);
  v1.use('/audit', auditRoutes);
  v1.use('/jobs', jobsRoutes);

  // AI/ML endpoints (persisted schemas ready; Python FastAPI services plug in later)
  v1.use('/forecasts', forecastsRoutes);
  v1.use('/models/forecasting', forecastModelsRouter);
  v1.use('/anomalies', anomaliesRoutes);
  v1.use('/assistant', assistantRoutes);

  return v1;
}
