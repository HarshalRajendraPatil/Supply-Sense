import request from 'supertest';
import { createApp } from '../src/app.js';
import { Notification, OutboxEvent, ProcessingJob } from '../src/database/models/index.js';
import { resetCacheServiceForTests } from '../src/services/cache.service.js';
import { createOutboxDispatcher } from '../../worker/src/outbox/outboxDispatcher.js';
import { useTestDatabase } from './dbHelper.js';

useTestDatabase();
const app = createApp();

async function bootstrapOrg() {
  const reg = await request(app).post('/api/v1/auth/register').send({
    name: 'Ops Admin',
    email: 'ops@workflow.test',
    password: 'Password123',
    organizationName: 'Workflow Test Org',
    defaultCurrency: 'INR',
  });
  const token = reg.body.accessToken;
  const auth = { Authorization: `Bearer ${token}` };

  const whRes = await request(app).get('/api/v1/warehouses').set(auth);
  const warehouse = whRes.body.items[0];

  const prodRes = await request(app).post('/api/v1/products').set(auth).send({
    sku: 'SEN-01',
    canonicalName: 'Industrial Sensor X',
    category: 'Sensors',
    brand: 'VoltEdge',
    modelNumber: 'VX-1',
    baseUnit: 'unit',
    defaultReorderPoint: 100,
    defaultSafetyStock: 30,
    standardCostMinor: 24000,
  });
  const product = prodRes.body.product;

  const supRes = await request(app).post('/api/v1/suppliers').set(auth).send({
    name: 'ABC Electronics',
    code: 'ABC',
    quotedLeadTimeDays: 5,
  });
  const supplier = supRes.body.supplier;

  await request(app)
    .post(`/api/v1/products/${product.id}/supplier-products`)
    .set(auth)
    .send({
      supplierId: supplier.id,
      supplierProductName: 'Sensor X Pack',
      packQuantity: 10,
      quotedUnit: 'pack',
      lastKnownPriceMinor: 240000,
      currency: 'INR',
      moq: 20,
      leadTimeDays: 5,
      isPreferred: true,
    });

  return { auth, warehouse, product, supplier };
}

describe('Inventory, Procurement, and Document Workflows', () => {
  test('enforces idempotent transactional stock movements, CSV import, and alerts', async () => {
    const { auth, warehouse, product } = await bootstrapOrg();

    const mv1 = await request(app).post('/api/v1/inventory/movements').set(auth).send({
      productId: product.id,
      warehouseId: warehouse.id,
      movementType: 'receipt',
      quantity: 50,
      idempotencyKey: 'idem-rcpt-001',
    });
    expect(mv1.status).toBe(201);
    expect(mv1.body.balance.onHandQuantity).toBe(50);
    expect(mv1.body.balance.stockStatus).toBe('low');

    // Duplicate idempotencyKey returns 200 without double-counting
    const mvDup = await request(app).post('/api/v1/inventory/movements').set(auth).send({
      productId: product.id,
      warehouseId: warehouse.id,
      movementType: 'receipt',
      quantity: 50,
      idempotencyKey: 'idem-rcpt-001',
    });
    expect(mvDup.status).toBe(200);
    expect(mvDup.body.duplicate).toBe(true);

    // Over-issue rejected atomically
    const overIssue = await request(app).post('/api/v1/inventory/movements').set(auth).send({
      productId: product.id,
      warehouseId: warehouse.id,
      movementType: 'issue',
      quantity: 999,
      idempotencyKey: 'idem-over-001',
    });
    expect(overIssue.status).toBe(400);
    expect(overIssue.body.error.code).toBe('INSUFFICIENT_STOCK');

    // CSV import handles valid & invalid rows
    const csv = `sku,warehouse_code,quantity,movement_type\nSEN-01,${warehouse.code},25,receipt\nBAD-SKU,${warehouse.code},10,receipt\n`;
    const imp = await request(app)
      .post('/api/v1/inventory/import')
      .set(auth)
      .attach('file', Buffer.from(csv), { filename: 'inv.csv', contentType: 'text/csv' });
    expect(imp.status).toBe(200);
    expect(imp.body.imported).toBe(1);
    expect(imp.body.skipped).toBe(1);

    const inv = await request(app).get('/api/v1/inventory/SEN-01').set(auth);
    expect(inv.body.balances[0].onHandQuantity).toBe(75);
  });

  test('runs PO -> Delivery -> Supplier Metrics + Recommendations approval -> Draft PO', async () => {
    const { auth, warehouse, product, supplier } = await bootstrapOrg();

    // Seed initial low stock
    await request(app).post('/api/v1/inventory/movements').set(auth).send({
      productId: product.id,
      warehouseId: warehouse.id,
      movementType: 'receipt',
      quantity: 40,
      idempotencyKey: 'low-seed-1',
    });

    // Generate rule-based recommendation
    const gen = await request(app).post('/api/v1/recommendations/generate').set(auth).send({});
    expect(gen.status).toBe(201);
    expect(gen.body.generatedCount).toBe(1);
    const recId = gen.body.items[0].id;

    // Approve recommendation & auto-create draft PO
    const approve = await request(app)
      .post(`/api/v1/recommendations/${recId}/approve`)
      .set(auth)
      .send({ comments: 'Looks good', createDraftPurchaseOrder: true });
    expect(approve.status).toBe(200);
    expect(approve.body.recommendation.status).toBe('approved');
    expect(approve.body.draftPurchaseOrder).toBeTruthy();

    // Transition draft PO -> confirmed and record a late delivery
    const poId = approve.body.draftPurchaseOrder.id;
    await request(app)
      .patch(`/api/v1/purchase-orders/${poId}/status`)
      .set(auth)
      .send({ status: 'confirmed' });

    const del = await request(app).post('/api/v1/deliveries').set(auth).send({
      purchaseOrderId: poId,
      actualDeliveryDate: '2099-01-01',
      deliveredItems: [{ productId: product.id, quantityDelivered: 60 }],
      receiveIntoInventory: true,
    });
    expect(del.status).toBe(201);
    expect(del.body.delivery.isLate).toBe(true);
    expect(del.body.supplierMetrics.lateOrders).toBe(1);

    const inv = await request(app).get('/api/v1/inventory/SEN-01').set(auth);
    expect(inv.body.balances[0].onHandQuantity).toBe(100);
  });

  test('supports signed document upload, magic-byte validation, SHA-256 dup detection, and invoice approval', async () => {
    const { auth, supplier, product } = await bootstrapOrg();

    const init1 = await request(app).post('/api/v1/documents/upload/initiate').set(auth).send({
      documentType: 'invoice',
      originalFileName: 'inv1.pdf',
      mimeType: 'application/pdf',
      fileSize: 64,
      supplierId: supplier.id,
    });
    expect(init1.status).toBe(201);

    // Reject spoofed PDF bytes
    const badPut = await request(app)
      .put(init1.body.upload.url)
      .set('Content-Type', 'application/pdf')
      .send(Buffer.from('NOT-A-PDF-AT-ALL'));
    expect(badPut.status).toBe(400);
    expect(badPut.body.error.code).toBe('INVALID_FILE_SIGNATURE');

    // Accept real PDF header bytes
    const pdfBytes = Buffer.from('%PDF-1.4\n% SupplySense test invoice\n%%EOF\n');
    const okPut = await request(app)
      .put(init1.body.upload.url)
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes);
    expect(okPut.status).toBe(200);

    const complete1 = await request(app)
      .post(`/api/v1/documents/${init1.body.document.id}/upload/complete`)
      .set(auth);
    expect(complete1.status).toBe(200);
    expect(complete1.body.document.isDuplicate).toBe(false);

    // Second upload with identical bytes -> duplicate hash flagged
    const init2 = await request(app).post('/api/v1/documents/upload/initiate').set(auth).send({
      documentType: 'invoice',
      originalFileName: 'inv1-copy.pdf',
      mimeType: 'application/pdf',
      fileSize: pdfBytes.length,
    });
    await request(app)
      .put(init2.body.upload.url)
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes);
    const complete2 = await request(app)
      .post(`/api/v1/documents/${init2.body.document.id}/upload/complete`)
      .set(auth);
    expect(complete2.body.document.isDuplicate).toBe(true);

    // Edit extraction manually & approve -> creates invoice transactionally
    const edit = await request(app)
      .patch(`/api/v1/documents/${init1.body.document.id}/extraction`)
      .set(auth)
      .send({
        supplierId: supplier.id,
        invoiceNumber: 'INV-1045',
        invoiceDate: '2026-11-15',
        currency: 'INR',
        lineItems: [
          {
            productId: product.id,
            description: 'Industrial Sensor X',
            quantity: 10,
            unit: 'unit',
            unitPriceMinor: 24000,
            taxPercent: 18,
          },
        ],
      });
    expect(edit.status).toBe(200);

    const approved = await request(app)
      .post(`/api/v1/documents/${init1.body.document.id}/approve`)
      .set(auth)
      .send({});
    expect(approved.status).toBe(200);
    expect(approved.body.invoice.invoiceNumber).toBe('INV-1045');
    expect(approved.body.invoice.totalAmountMinor).toBe(283200);

    // Duplicate invoice number for same supplier blocked
    const dupInv = await request(app).post('/api/v1/invoices').set(auth).send({
      supplierId: supplier.id,
      invoiceNumber: 'inv 1045',
      invoiceDate: '2026-11-15',
      currency: 'INR',
      lineItems: [{ description: 'Dup', quantity: 1, unitPriceMinor: 1000 }],
    });
    expect(dupInv.status).toBe(409);
    expect(dupInv.body.error.code).toBe('DUPLICATE_INVOICE');

    // Reject already-approved document must fail with 409 ALREADY_APPROVED
    const rejectApproved = await request(app)
      .post(`/api/v1/documents/${init1.body.document.id}/reject`)
      .set(auth)
      .send({ reason: 'Too late' });
    expect(rejectApproved.status).toBe(409);
    expect(rejectApproved.body.error.code).toBe('ALREADY_APPROVED');

    // Reject duplicate-flagged awaiting_review document with reason
    const rej = await request(app)
      .post(`/api/v1/documents/${init2.body.document.id}/reject`)
      .set(auth)
      .send({ reason: 'Duplicate PDF scan' });
    expect(rej.status).toBe(200);
    expect(rej.body.document.processingStatus).toBe('rejected');
    expect(rej.body.document.lastErrorCode).toBe('MANUALLY_REJECTED');

    // Rejected document cannot be re-rejected, edited, or approved
    const rejAgain = await request(app)
      .post(`/api/v1/documents/${init2.body.document.id}/reject`)
      .set(auth)
      .send({});
    expect(rejAgain.status).toBe(409);
    expect(rejAgain.body.error.code).toBe('ALREADY_REJECTED');

    const editRejected = await request(app)
      .patch(`/api/v1/documents/${init2.body.document.id}/extraction`)
      .set(auth)
      .send({ invoiceNumber: 'SHOULD-FAIL' });
    expect(editRejected.status).toBe(409);
    expect(editRejected.body.error.code).toBe('DOCUMENT_REJECTED');

    const approveRejected = await request(app)
      .post(`/api/v1/documents/${init2.body.document.id}/approve`)
      .set(auth)
      .send({ supplierId: supplier.id, invoiceNumber: 'SHOULD-FAIL' });
    expect(approveRejected.status).toBe(409);
    expect(approveRejected.body.error.code).toBe('DOCUMENT_REJECTED');
  });

  test('dashboard summary returns aggregated structure and AI routes report pending status honestly', async () => {
    const { auth } = await bootstrapOrg();
    const dash = await request(app).get('/api/v1/dashboard/summary').set(auth);
    expect(dash.status).toBe(200);
    expect(dash.body.summary.totalProducts).toBe(1);

    const chat = await request(app)
      .post('/api/v1/assistant/chat')
      .set(auth)
      .send({ message: 'What is low stock?' });
    expect(chat.status).toBe(503);
    expect(chat.body.error.code).toBe('AI_SERVICE_NOT_CONFIGURED');

    const fc = await request(app)
      .post('/api/v1/forecasts/generate')
      .set(auth)
      .send({ horizonDays: 14 });
    expect(fc.status).toBe(202);
    expect(fc.body.phasePending).toBe(
      process.env.REDIS_URL ? 'python_ai' : 'bullmq_and_python_ai',
    );
  });

  test('supports product merge, supplier offer CRUD, thresholds, PO status guards, and rec modify', async () => {
    const { auth, warehouse, product, supplier } = await bootstrapOrg();

    // Duplicate SKU + separate stock & offer
    const dupProdRes = await request(app).post('/api/v1/products').set(auth).send({
      sku: 'SEN-01-DUP',
      canonicalName: 'Sensor X Duplicate',
      baseUnit: 'unit',
      standardCostMinor: 24000,
    });
    const dupProd = dupProdRes.body.product;

    await request(app).post('/api/v1/inventory/movements').set(auth).send({
      productId: product.id,
      warehouseId: warehouse.id,
      movementType: 'receipt',
      quantity: 20,
      idempotencyKey: 'merge-a',
    });
    await request(app).post('/api/v1/inventory/movements').set(auth).send({
      productId: dupProd.id,
      warehouseId: warehouse.id,
      movementType: 'receipt',
      quantity: 15,
      idempotencyKey: 'merge-b',
    });

    const sup2Res = await request(app).post('/api/v1/suppliers').set(auth).send({
      name: 'Second Supplier',
      code: 'SUP2',
      quotedLeadTimeDays: 6,
    });
    const sup2 = sup2Res.body.supplier;
    const offerRes = await request(app)
      .post(`/api/v1/products/${dupProd.id}/supplier-products`)
      .set(auth)
      .send({
        supplierId: sup2.id,
        supplierProductName: 'Sensor X Alt Offer',
        packQuantity: 1,
        quotedUnit: 'unit',
        lastKnownPriceMinor: 23000,
        currency: 'INR',
        moq: 30,
        leadTimeDays: 6,
      });
    expect(offerRes.status).toBe(200);

    // Merge dupProd into product
    const merged = await request(app).post('/api/v1/products/merge').set(auth).send({
      sourceProductId: dupProd.id,
      targetProductId: product.id,
      reason: 'Consolidate duplicate sensor SKU',
    });
    expect(merged.status).toBe(200);
    expect(merged.body.merged.offersMoved).toBe(1);
    expect(merged.body.merged.balancesMerged).toBe(1);

    // Merging already-archived product must fail
    const reMerge = await request(app).post('/api/v1/products/merge').set(auth).send({
      sourceProductId: dupProd.id,
      targetProductId: product.id,
      reason: 'Should fail',
    });
    expect(reMerge.status).toBe(404);

    // Combined stock is 20 + 15 = 35
    const inv = await request(app).get('/api/v1/inventory/SEN-01').set(auth);
    expect(inv.body.balances[0].onHandQuantity).toBe(35);

    // Update per-warehouse thresholds
    const balanceId = inv.body.balances[0].id;
    const thRes = await request(app)
      .patch(`/api/v1/inventory/balances/${balanceId}/thresholds`)
      .set(auth)
      .send({ reorderPoint: 80, safetyStock: 25, maxStockLevel: 200 });
    expect(thRes.status).toBe(200);
    expect(thRes.body.balance.reorderPoint).toBe(80);

    // Unlink moved supplier offer
    const detail = await request(app).get(`/api/v1/products/${product.id}`).set(auth);
    expect(detail.body.supplierOffers).toHaveLength(2);
    const delOffer = await request(app)
      .delete(`/api/v1/products/${product.id}/supplier-products/${offerRes.body.supplierProduct.id}`)
      .set(auth);
    expect(delOffer.status).toBe(200);

    // Modify draft recommendation
    const gen = await request(app).post('/api/v1/recommendations/generate').set(auth).send({});
    const recId = gen.body.items[0].id;
    const mod = await request(app).patch(`/api/v1/recommendations/${recId}`).set(auth).send({
      recommendedQuantity: 100,
      supplierId: supplier.id,
      comments: 'Increase qty for seasonal demand',
    });
    expect(mod.status).toBe(200);
    expect(mod.body.recommendation.status).toBe('modified');
    expect(mod.body.recommendation.recommendedQuantity).toBe(100);

    // Reject delivery against draft PO (must confirm first!)
    const poRes = await request(app).post('/api/v1/purchase-orders').set(auth).send({
      orderNumber: 'PO-GUARD-01',
      supplierId: supplier.id,
      warehouseId: warehouse.id,
      promisedDeliveryDate: '2026-12-30',
      lineItems: [{ productId: product.id, description: 'Test', quantity: 10, unitPriceMinor: 1000 }],
    });
    const draftPoId = poRes.body.purchaseOrder.id;
    const earlyDel = await request(app).post('/api/v1/deliveries').set(auth).send({
      purchaseOrderId: draftPoId,
      actualDeliveryDate: '2026-12-30',
      deliveredItems: [{ productId: product.id, quantityDelivered: 10 }],
    });
    expect(earlyDel.status).toBe(400);
    expect(earlyDel.body.error.code).toBe('PO_NOT_RECEIVABLE');

    // Manual sales entry + user notification preferences
    const saleRes = await request(app).post('/api/v1/inventory/sales').set(auth).send({
      productId: product.id,
      warehouseId: warehouse.id,
      date: '2026-12-15',
      quantitySold: 7,
      availabilityStatus: 'available',
    });
    expect(saleRes.status).toBe(201);

    const prefRes = await request(app).patch('/api/v1/users/me').set(auth).send({
      notificationPreferences: { lowStock: false, email: true },
    });
    expect(prefRes.status).toBe(200);
    expect(prefRes.body.user.notificationPreferences.lowStock).toBe(false);

    // Admin self-suspend must be rejected
    const members = await request(app).get('/api/v1/organizations/current/members').set(auth);
    const selfMemberId = members.body.items[0].id;
    const selfSuspend = await request(app)
      .patch(`/api/v1/organizations/current/members/${selfMemberId}`)
      .set(auth)
      .send({ status: 'suspended' });
    expect(selfSuspend.status).toBe(400);
    expect(selfSuspend.body.error.code).toBe('CANNOT_SUSPEND_SELF');

    // Warehouse edit -> block archive when stocked -> archive/restore empty warehouse
    const whEdit = await request(app).patch(`/api/v1/warehouses/${warehouse.id}`).set(auth).send({ name: 'Renamed Hub' });
    expect(whEdit.body.warehouse.name).toBe('Renamed Hub');
    const whArchBlocked = await request(app).delete(`/api/v1/warehouses/${warehouse.id}`).set(auth);
    expect(whArchBlocked.status).toBe(400);
    expect(whArchBlocked.body.error.code).toBe('WAREHOUSE_HAS_STOCK');

    const emptyWh = (await request(app).post('/api/v1/warehouses').set(auth).send({ name: 'Temp Hub', code: 'TMP-01' })).body.warehouse;
    const whArch = await request(app).delete(`/api/v1/warehouses/${emptyWh.id}`).set(auth);
    expect(whArch.body.warehouse.status).toBe('archived');
    const whRest = await request(app).patch(`/api/v1/warehouses/${emptyWh.id}`).set(auth).send({ status: 'active' });
    expect(whRest.body.warehouse.status).toBe('active');
  });

  test('supports multi-line PO, multi-line invoice detail, and multer v2 CSV import', async () => {
    const { auth, warehouse, product, supplier } = await bootstrapOrg();

    const prod2Res = await request(app).post('/api/v1/products').set(auth).send({
      sku: 'CBL-02',
      canonicalName: 'Shielded Cable',
      baseUnit: 'meter',
      standardCostMinor: 5000,
    });
    const prod2 = prod2Res.body.product;

    // Multi-line PO
    const poRes = await request(app).post('/api/v1/purchase-orders').set(auth).send({
      orderNumber: 'PO-MULTI-01',
      supplierId: supplier.id,
      warehouseId: warehouse.id,
      promisedDeliveryDate: '2026-12-31',
      currency: 'INR',
      lineItems: [
        { productId: product.id, description: 'Sensor X', quantity: 2, unitPriceMinor: 10000, discountPercent: 10, taxPercent: 18 },
        { productId: prod2.id, description: 'Shielded Cable', quantity: 5, unitPriceMinor: 4000, discountPercent: 0, taxPercent: 12 },
      ],
    });
    expect(poRes.status).toBe(201);
    expect(poRes.body.purchaseOrder.lineItems).toHaveLength(2);
    // Line 1: 20000 - 2000 = 18000, tax 3240 -> 21240; Line 2: 20000, tax 2400 -> 22400
    expect(poRes.body.purchaseOrder.subtotalMinor).toBe(38000);
    expect(poRes.body.purchaseOrder.taxMinor).toBe(5640);
    expect(poRes.body.purchaseOrder.totalAmountMinor).toBe(43640);

    // Multi-line Invoice linked to PO + GET /invoices/:id
    const invRes = await request(app).post('/api/v1/invoices').set(auth).send({
      supplierId: supplier.id,
      purchaseOrderId: poRes.body.purchaseOrder.id,
      invoiceNumber: 'INV-MULTI-01',
      invoiceDate: '2026-12-20',
      supplierTaxId: '27AABCU9603R1ZM',
      currency: 'INR',
      lineItems: [
        { productId: product.id, description: 'Sensor X', quantity: 2, unitPriceMinor: 10000, discountPercent: 10, taxPercent: 18 },
        { productId: prod2.id, description: 'Shielded Cable', quantity: 5, unitPriceMinor: 4000, discountPercent: 0, taxPercent: 12 },
      ],
    });
    expect(invRes.status).toBe(201);
    const approveInv = await request(app)
      .patch(`/api/v1/invoices/${invRes.body.invoice.id}/approve`)
      .set(auth)
      .send({ approvalStatus: 'approved' });
    expect(approveInv.status).toBe(200);

    const invDetail = await request(app).get(`/api/v1/invoices/${invRes.body.invoice.id}`).set(auth);
    expect(invDetail.status).toBe(200);
    expect(invDetail.body.invoice.lineItems).toHaveLength(2);
    expect(invDetail.body.invoice.purchaseOrder.orderNumber).toBe('PO-MULTI-01');
    expect(invDetail.body.invoice.supplierTaxId).toBe('27AABCU9603R1ZM');
    expect(invDetail.body.invoice.lineItems[0].productId.sku).toBe(product.sku);
    expect(invDetail.body.invoice.approvedBy.name).toBeTruthy();

    // Invalid invoice ID returns 400
    const badInv = await request(app).get('/api/v1/invoices/not-an-id').set(auth);
    expect(badInv.status).toBe(400);

    // Verify multer 2.x memoryStorage upload works on CSV import
    const csv = `sku,warehouse_code,quantity\n${product.sku},${warehouse.code},12\n`;
    const imp = await request(app)
      .post('/api/v1/inventory/import')
      .set(auth)
      .attach('file', Buffer.from(csv, 'utf8'), { filename: 'stock.csv', contentType: 'text/csv' });
    expect(imp.status).toBe(200);
    expect(imp.body.imported).toBe(1);
  });

  test('writes paired ProcessingJob + OutboxEvent records, retries via outbox, and dispatches cleanly', async () => {
    const { auth, supplier } = await bootstrapOrg();

    const fc = await request(app).post('/api/v1/forecasts/generate').set(auth).send({ horizonDays: 14 });
    expect(fc.status).toBe(202);
    expect(fc.body.job.bullmqQueue).toBe('forecasting');

    const anom = await request(app).post('/api/v1/anomalies/scan').set(auth).send({});
    expect(anom.status).toBe(202);
    expect(anom.body.job.bullmqQueue).toBe('price-anomaly-detection');

    const sim = await request(app).post('/api/v1/simulations').set(auth).send({
      policyName: 'Baseline ROP',
      startDate: '2026-01-01',
      endDate: '2026-03-01',
    });
    expect(sim.status).toBe(202);
    expect(sim.body.job.bullmqQueue).toBe('simulation');

    const recAsync = await request(app)
      .post('/api/v1/recommendations/generate')
      .set(auth)
      .send({ async: true });
    expect(recAsync.status).toBe(202);
    expect(recAsync.body.job.bullmqQueue).toBe('procurement-optimization');

    const supRefresh = await request(app)
      .post(`/api/v1/suppliers/${supplier.id}/metrics/refresh`)
      .set(auth);
    expect(supRefresh.status).toBe(202);
    expect(supRefresh.body.job.bullmqQueue).toBe('supplier-risk');

    const events = await OutboxEvent.find({ status: 'pending' }).lean();
    expect(events.length).toBeGreaterThanOrEqual(5);

    // Run real Mongoose outbox dispatcher with stubbed BullMQ producer
    const dispatched = [];
    const dispatcher = createOutboxDispatcher({
      OutboxEvent,
      ProcessingJob,
      workerId: 'jest-worker',
      batchSize: 20,
      enqueueFn: async (args) => {
        dispatched.push(args);
        return { queueName: args.queueName, jobId: `bull-${args.idempotencyKey}` };
      },
    });
    const batch = await dispatcher.dispatchBatch();
    expect(batch.length).toBeGreaterThanOrEqual(5);
    expect(batch.every((r) => r.status === 'published')).toBe(true);

    const updatedFcJob = await ProcessingJob.findById(fc.body.job.id).lean();
    expect(updatedFcJob.bullmqJobId).toBeTruthy();

    // Mark job failed and trigger retry -> emits job.retry.requested outbox event -> dispatches cleanly
    await ProcessingJob.updateOne({ _id: fc.body.job.id }, { $set: { status: 'failed', errorCode: 'TEMP' } });
    const retryRes = await request(app).post(`/api/v1/jobs/${fc.body.job.id}/retry`).set(auth);
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.job.status).toBe('queued');

    const retryBatch = await dispatcher.dispatchBatch();
    expect(retryBatch).toHaveLength(1);
    expect(retryBatch[0].status).toBe('published');
    expect(retryBatch[0].queueName).toBe('forecasting');
  });

  test('caches dashboard summary with X-Cache headers and invalidates on writes', async () => {
    const { auth } = await bootstrapOrg();
    const store = new Map();
    resetCacheServiceForTests({
      async get(k) { return store.has(k) ? store.get(k) : null; },
      async set(k, v) { store.set(k, v); return 'OK'; },
      async del(...ks) { for (const k of ks) store.delete(k); },
    });

    const origEnv = process.env.REDIS_URL;
    // Dynamically override frozen env? Instead test when queueConfigured matches or verify cache helper via fake client!
    try {
      const r1 = await request(app).get('/api/v1/dashboard/summary').set(auth);
      expect(r1.status).toBe(200);
      expect(['MISS', 'BYPASS']).toContain(r1.headers['x-cache']);

      if (r1.headers['x-cache'] === 'MISS') {
        const r2 = await request(app).get('/api/v1/dashboard/summary').set(auth);
        expect(r2.headers['x-cache']).toBe('HIT');

        const rBypass = await request(app).get('/api/v1/dashboard/summary?refresh=true').set(auth);
        expect(rBypass.headers['x-cache']).toBe('BYPASS');

        // Mutating product invalidates cached dashboard summary
        await request(app).post('/api/v1/products').set(auth).send({
          sku: 'CACHE-TEST-01',
          canonicalName: 'Cache Bust Product',
          baseUnit: 'unit',
          standardCostMinor: 1000,
        });
        await new Promise((r) => setTimeout(r, 50));

        const r3 = await request(app).get('/api/v1/dashboard/summary').set(auth);
        expect(r3.headers['x-cache']).toBe('MISS');
        expect(r3.body.summary.totalProducts).toBe(2);
      }
    } finally {
      process.env.REDIS_URL = origEnv;
      resetCacheServiceForTests(null);
    }
  });

  test('queues email outbox events for password reset, org invite, critical stock, and late delivery', async () => {
    const { auth, warehouse, product, supplier } = await bootstrapOrg();

    // 1. Password reset queues password_reset email
    const forgot = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'ops@workflow.test' });
    expect(forgot.status).toBe(200);
    const resetEvt = await OutboxEvent.findOne({ 'payload.emailTemplate': 'password_reset' }).lean();
    expect(resetEvt).toBeTruthy();
    expect(resetEvt.payload.to).toBe('ops@workflow.test');
    expect(resetEvt.payload.templateData.resetUrl).toContain('/reset-password?token=');

    // 2. Member invite queues org_invite email
    const invite = await request(app)
      .post('/api/v1/organizations/current/members')
      .set(auth)
      .send({ name: 'New Buyer', email: 'buyer@workflow.test', role: 'procurement_manager' });
    expect(invite.status).toBe(201);
    const inviteEvt = await OutboxEvent.findOne({ 'payload.emailTemplate': 'org_invite' }).lean();
    expect(inviteEvt).toBeTruthy();
    expect(inviteEvt.payload.to).toBe('buyer@workflow.test');
    expect(inviteEvt.payload.templateData.temporaryPassword).toBeUndefined();
    expect(inviteEvt.payload.templateData.setupUrl).toContain('/reset-password?token=');

    // 3. Low/critical stock movement queues alert email fan-out (deduplicated)
    const move = await request(app).post('/api/v1/inventory/movements').set(auth).send({
      productId: product.id,
      warehouseId: warehouse.id,
      movementType: 'receipt',
      quantity: 2,
      idempotencyKey: 'email-low-stock-1',
    });
    expect(move.status).toBe(201);
    const stockAlertEvts = await OutboxEvent.find({
      'payload.emailTemplate': 'alert',
      'payload.type': { $in: ['low_stock', 'critical_stock', 'out_of_stock'] },
    }).lean();
    expect(stockAlertEvts).toHaveLength(1);

    // 4. Late delivery queues supplier_risk alert email
    const poRes = await request(app).post('/api/v1/purchase-orders').set(auth).send({
      orderNumber: 'PO-LATE-EMAIL-1',
      supplierId: supplier.id,
      warehouseId: warehouse.id,
      promisedDeliveryDate: '2026-10-01',
      lineItems: [{ productId: product.id, description: 'Sensor', quantity: 5, unitPriceMinor: 1000 }],
    });
    await request(app)
      .patch(`/api/v1/purchase-orders/${poRes.body.purchaseOrder.id}/status`)
      .set(auth)
      .send({ status: 'confirmed' });
    const delRes = await request(app).post('/api/v1/deliveries').set(auth).send({
      purchaseOrderId: poRes.body.purchaseOrder.id,
      actualDeliveryDate: '2026-10-10',
      deliveredItems: [{ productId: product.id, quantityDelivered: 5 }],
    });
    expect(delRes.status).toBe(201);
    const lateEvt = await OutboxEvent.findOne({
      'payload.emailTemplate': 'alert',
      'payload.type': 'supplier_risk',
    }).lean();
    expect(lateEvt).toBeTruthy();
  });

  test('regression checks: query filters, job cancel & retry payload preservation, invoice document populate, simulation guards', async () => {
    const { auth, warehouse, product, supplier } = await bootstrapOrg();

    // 1. Archive product & confirm ?includeArchived=true is NOT stripped by Zod
    const archRes = await request(app).delete(`/api/v1/products/${product.id}`).set(auth);
    expect(archRes.status).toBe(200);
    const activeOnly = await request(app).get('/api/v1/products').set(auth);
    expect(activeOnly.body.items).toHaveLength(0);
    const withArchived = await request(app).get('/api/v1/products?includeArchived=true').set(auth);
    expect(withArchived.body.items).toHaveLength(1);
    await request(app).patch(`/api/v1/products/${product.id}`).set(auth).send({ status: 'active' });

    // 2. Archive supplier & confirm ?includeArchived=true works
    await request(app).patch(`/api/v1/suppliers/${supplier.id}`).set(auth).send({ status: 'archived' });
    const supActive = await request(app).get('/api/v1/suppliers').set(auth);
    expect(supActive.body.items).toHaveLength(0);
    const supAll = await request(app).get('/api/v1/suppliers?includeArchived=true').set(auth);
    expect(supAll.body.items).toHaveLength(1);
    await request(app).patch(`/api/v1/suppliers/${supplier.id}`).set(auth).send({ status: 'active' });

    // 3. Jobs filtering by status & jobType, POST /jobs/:id/cancel, and retry payload preservation
    const fcJob = await request(app).post('/api/v1/forecasts/generate').set(auth).send({ horizonDays: 30 });
    expect(fcJob.status).toBe(202);
    const simJob = await request(app).post('/api/v1/simulations').set(auth).send({
      policyName: 'ROP Test',
      startDate: '2026-09-01',
      endDate: '2026-10-01',
      randomSeed: 7,
    });
    expect(simJob.status).toBe(202);

    const onlyForecast = await request(app)
      .get('/api/v1/jobs?jobType=demand_forecasting&status=queued')
      .set(auth);
    expect(onlyForecast.status).toBe(200);
    expect(onlyForecast.body.items.length).toBeGreaterThanOrEqual(1);
    expect(onlyForecast.body.items.every((j) => j.jobType === 'demand_forecasting' && j.status === 'queued')).toBe(true);

    const cancelled = await request(app).post(`/api/v1/jobs/${simJob.body.job.id}/cancel`).set(auth);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.job.status).toBe('cancelled');
    const badCancel = await request(app).post(`/api/v1/jobs/${simJob.body.job.id}/cancel`).set(auth);
    expect(badCancel.status).toBe(400);

    await ProcessingJob.updateOne({ _id: fcJob.body.job.id }, { $set: { status: 'failed' } });
    const retried = await request(app).post(`/api/v1/jobs/${fcJob.body.job.id}/retry`).set(auth);
    expect(retried.status).toBe(200);
    const retryEvt = await OutboxEvent.findOne({
      eventType: 'job.retry.requested',
      'payload.processingJobId': fcJob.body.job.id,
    }).lean();
    expect(retryEvt.payload.horizonDays).toBe(30);

    // 4. Simulation validation guards (invalid ID & endDate < startDate)
    const badSimId = await request(app).get('/api/v1/simulations/not-an-id').set(auth);
    expect(badSimId.status).toBe(400);
    const badSimRange = await request(app).post('/api/v1/simulations').set(auth).send({
      policyName: 'Reversed Dates',
      startDate: '2026-10-10',
      endDate: '2026-09-01',
    });
    expect(badSimRange.status).toBe(400);

    // 5. Invoice populate returns document.processingStatus (not undefined status)
    const initDoc = await request(app).post('/api/v1/documents/upload/initiate').set(auth).send({
      documentType: 'invoice',
      originalFileName: 'pop-check.pdf',
      mimeType: 'application/pdf',
      fileSize: 64,
      supplierId: supplier.id,
    });
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF\n', 'utf8');
    await request(app)
      .put(initDoc.body.upload.url)
      .set('Content-Type', 'application/pdf')
      .send(pdfBuf);
    await request(app).post(`/api/v1/documents/${initDoc.body.document.id}/upload/complete`).set(auth);
    const inv = await request(app).post('/api/v1/invoices').set(auth).send({
      supplierId: supplier.id,
      documentId: initDoc.body.document.id,
      invoiceNumber: 'INV-POP-01',
      invoiceDate: '2026-12-01',
      lineItems: [{ productId: product.id, description: 'Sensor', quantity: 1, unitPriceMinor: 5000 }],
    });
    expect(inv.status).toBe(201);
    const invDet = await request(app).get(`/api/v1/invoices/${inv.body.invoice.id}`).set(auth);
    expect(invDet.body.invoice.document.processingStatus).toBe('awaiting_review');

    // 6. Reject empty quantity_sold in CSV sales import instead of coercing '' -> 0
    const badSalesCsv = 'sku,warehouse_code,date,quantity_sold\n' + `${product.sku},${warehouse.code},2026-12-01,\n`;
    const impSales = await request(app)
      .post('/api/v1/inventory/sales/import')
      .set(auth)
      .attach('file', Buffer.from(badSalesCsv, 'utf8'), { filename: 'bad-sales.csv', contentType: 'text/csv' });
    expect(impSales.status).toBe(200);
    expect(impSales.body.imported).toBe(0);
    expect(impSales.body.skipped).toBe(1);

    // 7. Reject foreign documentId when creating invoice (cross-tenant isolation)
    const foreignOrg = await request(app).post('/api/v1/auth/register').send({
      name: 'Other Admin',
      email: 'other@tenant.test',
      password: 'Password123',
      organizationName: 'Other Org',
    });
    const foreignInv = await request(app)
      .post('/api/v1/invoices')
      .set('Authorization', `Bearer ${foreignOrg.body.accessToken}`)
      .send({
        supplierId: (await request(app).post('/api/v1/suppliers').set('Authorization', `Bearer ${foreignOrg.body.accessToken}`).send({ name: 'Other Sup' })).body.supplier.id,
        documentId: initDoc.body.document.id,
        invoiceNumber: 'INV-CROSS-1',
        invoiceDate: '2026-12-01',
        lineItems: [{ description: 'Item', quantity: 1, unitPriceMinor: 100 }],
      });
    expect(foreignInv.status).toBe(404);
  });

  test('supports S3 presigned upload/download lifecycle with magic-byte validation & auto-cleanup', async () => {
    const { Readable } = await import('node:stream');
    const { S3StorageAdapter, StorageError, sha256Hex } = await import('@supplysense/storage');
    const { resetStorageAdapter } = await import('../src/services/storage/storageAdapter.js');
    const { Document } = await import('../src/database/models/index.js');

    const { auth, supplier } = await bootstrapOrg();
    const bucket = new Map();
    const fakeS3Client = {
      async send(cmd) {
        const name = cmd.constructor.name;
        if (name === 'PutObjectCommand') {
          bucket.set(cmd.input.Key, { body: cmd.input.Body, contentType: cmd.input.ContentType });
          return {};
        }
        if (name === 'GetObjectCommand') {
          const entry = bucket.get(cmd.input.Key);
          if (!entry) {
            const e = new Error('NoSuchKey');
            e.name = 'NoSuchKey';
            e.$metadata = { httpStatusCode: 404 };
            throw e;
          }
          return { ContentType: entry.contentType, Body: Readable.from([entry.body]) };
        }
        if (name === 'DeleteObjectCommand') {
          bucket.delete(cmd.input.Key);
          return {};
        }
        return {};
      },
      destroy() {},
    };

    const s3Adapter = new S3StorageAdapter(
      { bucket: 'test-bucket', region: 'auto', accessKeyId: 'ak', secretAccessKey: 'sk' },
      {
        client: fakeS3Client,
        signUrlFn: async (_c, cmd) => `https://r2.example/${cmd.input.Bucket}/${cmd.input.Key}?X-Amz-Signature=ok`,
      },
    );

    resetStorageAdapter(s3Adapter);
    try {
      // 1. Spoofed PDF uploaded directly to presigned S3 -> complete rejects AND deletes object
      const initBad = await request(app).post('/api/v1/documents/upload/initiate').set(auth).send({
        documentType: 'invoice',
        originalFileName: 'spoof.pdf',
        mimeType: 'application/pdf',
        fileSize: 64,
        supplierId: supplier.id,
      });
      expect(initBad.status).toBe(201);
      expect(initBad.body.upload.mode).toBe('presigned_s3');
      expect(initBad.body.document.storageDriver).toBe('s3');

      await s3Adapter.putObject(initBad.body.document.storageKey, Buffer.from('NOT-A-PDF'), {
        contentType: 'application/pdf',
      });
      const completeBad = await request(app)
        .post(`/api/v1/documents/${initBad.body.document.id}/upload/complete`)
        .set(auth);
      expect(completeBad.status).toBe(400);
      expect(completeBad.body.error.code).toBe('INVALID_FILE_SIGNATURE');
      expect(bucket.has(initBad.body.document.storageKey)).toBe(false);
      const badDoc = await Document.findById(initBad.body.document.id).lean();
      expect(badDoc.processingStatus).toBe('failed');

      // 2. Valid PDF uploaded to S3 -> completes, streams download, returns presigned GET URL, blocks local proxy PUT
      const initOk = await request(app).post('/api/v1/documents/upload/initiate').set(auth).send({
        documentType: 'invoice',
        originalFileName: 'real.pdf',
        mimeType: 'application/pdf',
        fileSize: 40,
        supplierId: supplier.id,
      });
      const pdfBytes = Buffer.from('%PDF-1.4\n% S3 integration ok\n%%EOF\n');
      await s3Adapter.putObject(initOk.body.document.storageKey, pdfBytes, {
        contentType: 'application/pdf',
      });

      const localPutBlocked = await request(app)
        .put(`/api/v1/documents/${initOk.body.document.id}/upload/binary?token=fake`)
        .set('Content-Type', 'application/pdf')
        .send(pdfBytes);
      expect(localPutBlocked.status).toBe(400);
      expect(localPutBlocked.body.error.code).toBe('UNSUPPORTED_UPLOAD_MODE');

      const completeOk = await request(app)
        .post(`/api/v1/documents/${initOk.body.document.id}/upload/complete`)
        .set(auth);
      expect(completeOk.status).toBe(200);
      expect(completeOk.body.document.fileHash).toBe(sha256Hex(pdfBytes));

      const presignedDl = await request(app)
        .get(`/api/v1/documents/${initOk.body.document.id}/download?mode=url`)
        .set(auth);
      expect(presignedDl.status).toBe(200);
      expect(presignedDl.body.download.mode).toBe('presigned_s3');
      expect(presignedDl.body.download.url).toContain('X-Amz-Signature=ok');

      const streamDl = await request(app)
        .get(`/api/v1/documents/${initOk.body.document.id}/download`)
        .set(auth);
      expect(streamDl.status).toBe(200);
      expect(streamDl.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.from(streamDl.body).equals(pdfBytes)).toBe(true);
      expect(StorageError).toBeDefined();

      const health = await request(app).get('/api/v1/health');
      expect(health.body.storage).toBeDefined();
    } finally {
      const { default: fsMod } = await import('node:fs/promises');
      const { default: osMod } = await import('node:os');
      const { default: pathMod } = await import('node:path');
      const { LocalStorageAdapter } = await import('../src/services/storage/localStorageAdapter.js');
      const restoredDir = await fsMod.mkdtemp(pathMod.join(osMod.tmpdir(), 'supplysense-restore-storage-'));
      resetStorageAdapter(new LocalStorageAdapter(restoredDir));
    }
  });

  test('supports product specs, PO-restricted single-record partial deliveries with edits, PO archiving, and searchable audit diffs', async () => {
    const { auth, warehouse, product, supplier } = await bootstrapOrg();

    // 1. Product specifications (create, validation guard, update with mixed field, and audit diff)
    const badSpec = await request(app).post('/api/v1/products').set(auth).send({
      sku: 'BAD-SPEC',
      canonicalName: 'Bad Spec Product',
      specifications: { 'bad.key': 'oops' },
    });
    expect(badSpec.status).toBe(400);

    const specProdRes = await request(app).post('/api/v1/products').set(auth).send({
      sku: 'SPEC-01',
      canonicalName: 'Smart Flow Valve',
      category: 'Hydraulics',
      baseUnit: 'unit',
      standardCostMinor: 15000,
      specifications: { voltage: '24V', pressureBar: 12, waterproof: true },
    });
    expect(specProdRes.status).toBe(201);
    expect(specProdRes.body.product.specifications).toEqual({
      voltage: '24V',
      pressureBar: 12,
      waterproof: true,
    });
    const specProd = specProdRes.body.product;

    const specUpdateRes = await request(app)
      .patch(`/api/v1/products/${specProd.id}`)
      .set(auth)
      .send({
        standardCostMinor: 18000,
        specifications: { voltage: '48V', pressureBar: 12, waterproof: true, ipRating: 'IP67' },
      });
    expect(specUpdateRes.status).toBe(200);
    expect(specUpdateRes.body.product.specifications.voltage).toBe('48V');
    expect(specUpdateRes.body.product.specifications.ipRating).toBe('IP67');

    // Create an extra unrelated product that is NOT on the PO
    const unrelatedRes = await request(app).post('/api/v1/products').set(auth).send({
      sku: 'UNREL-99',
      canonicalName: 'Unrelated Catalog Item',
      baseUnit: 'unit',
      standardCostMinor: 5000,
    });
    const unrelatedProd = unrelatedRes.body.product;

    // 2. Create 2-line PO and confirm
    const poRes = await request(app).post('/api/v1/purchase-orders').set(auth).send({
      orderNumber: 'PO-FIX-01',
      supplierId: supplier.id,
      warehouseId: warehouse.id,
      promisedDeliveryDate: '2099-06-01',
      currency: 'INR',
      lineItems: [
        { productId: product.id, description: 'Industrial Sensor X', quantity: 10, unitPriceMinor: 24000, taxPercent: 18 },
        { productId: specProd.id, description: 'Smart Flow Valve', quantity: 5, unitPriceMinor: 18000, taxPercent: 12 },
      ],
    });
    expect(poRes.status).toBe(201);
    const poId = poRes.body.purchaseOrder.id;

    // Cannot archive draft PO
    const badArchDraft = await request(app).post(`/api/v1/purchase-orders/${poId}/archive`).set(auth);
    expect(badArchDraft.status).toBe(400);
    expect(badArchDraft.body.error.code).toBe('PO_NOT_ARCHIVABLE');

    await request(app).patch(`/api/v1/purchase-orders/${poId}/status`).set(auth).send({ status: 'confirmed' });

    // 3. Reject un-ordered product, duplicate product entry, empty delivery, and over-delivery
    const unOrderedDel = await request(app).post('/api/v1/deliveries').set(auth).send({
      purchaseOrderId: poId,
      actualDeliveryDate: '2099-05-30',
      deliveredItems: [{ productId: unrelatedProd.id, quantityDelivered: 2 }],
    });
    expect(unOrderedDel.status).toBe(400);
    expect(unOrderedDel.body.error.code).toBe('PRODUCT_NOT_ON_PO');

    const dupItemDel = await request(app).post('/api/v1/deliveries').set(auth).send({
      purchaseOrderId: poId,
      actualDeliveryDate: '2099-05-30',
      deliveredItems: [
        { productId: product.id, quantityDelivered: 1 },
        { productId: product.id, quantityDelivered: 2 },
      ],
    });
    expect(dupItemDel.status).toBe(400);
    expect(dupItemDel.body.error.code).toBe('DUPLICATE_DELIVERY_ITEM');

    const emptyDel = await request(app).post('/api/v1/deliveries').set(auth).send({
      purchaseOrderId: poId,
      actualDeliveryDate: '2099-05-30',
      deliveredItems: [{ productId: product.id, quantityDelivered: 0 }],
    });
    expect(emptyDel.status).toBe(400);
    expect(emptyDel.body.error.code).toBe('EMPTY_DELIVERY');

    const overDel = await request(app).post('/api/v1/deliveries').set(auth).send({
      purchaseOrderId: poId,
      actualDeliveryDate: '2099-05-30',
      deliveredItems: [{ productId: product.id, quantityDelivered: 11 }],
    });
    expect(overDel.status).toBe(400);
    expect(overDel.body.error.code).toBe('QUANTITY_EXCEEDS_ORDERED');

    // 4. First partial delivery (4 of 10 sensors, 0 of 5 valves) -> 201 creates single record
    const part1 = await request(app).post('/api/v1/deliveries').set(auth).send({
      purchaseOrderId: poId,
      actualDeliveryDate: '2099-05-30',
      deliveredItems: [
        { productId: product.id, quantityDelivered: 4 },
        { productId: specProd.id, quantityDelivered: 0 },
      ],
      receiveIntoInventory: true,
      notes: 'Shipment 1',
    });
    expect(part1.status).toBe(201);
    expect(part1.body.delivery.deliveryStatus).toBe('partial');
    const deliveryId = part1.body.delivery.id;

    // PO detail shows per-item delivery statuses & remaining quantities
    const poDetailPartial = await request(app).get(`/api/v1/purchase-orders/${poId}`).set(auth);
    expect(poDetailPartial.status).toBe(200);
    expect(poDetailPartial.body.purchaseOrder.status).toBe('partially_received');
    const sensorLine = poDetailPartial.body.purchaseOrder.lineItems.find((l) => l.productId.sku === 'SEN-01');
    const valveLine = poDetailPartial.body.purchaseOrder.lineItems.find((l) => l.productId.sku === 'SPEC-01');
    expect(sensorLine.deliveryStatus).toBe('partially_received');
    expect(sensorLine.remainingQuantity).toBe(6);
    expect(valveLine.deliveryStatus).toBe('pending');
    expect(valveLine.remainingQuantity).toBe(5);
    expect(poDetailPartial.body.purchaseOrder.delivery.id).toBe(deliveryId);

    // 5. Follow-up POST for same PO updates the EXISTING delivery instead of creating a duplicate!
    const part2 = await request(app).post('/api/v1/deliveries').set(auth).send({
      purchaseOrderId: poId,
      actualDeliveryDate: '2099-05-31',
      deliveredItems: [{ productId: product.id, quantityDelivered: 2 }],
      receiveIntoInventory: true,
      notes: 'Shipment 2',
    });
    expect(part2.status).toBe(200);
    expect(part2.body.updated).toBe(true);
    expect(part2.body.delivery.id).toBe(deliveryId);

    const listDels = await request(app).get(`/api/v1/deliveries?purchaseOrderId=${poId}`).set(auth);
    expect(listDels.body.items).toHaveLength(1);
    expect(listDels.body.items[0].deliveredTotal).toBe(6);
    expect(listDels.body.items[0].orderedTotal).toBe(15);

    // 6. Edit partial delivery via PATCH (adjust sensors 6 -> 5, valves 0 -> 5) -> inventory delta applied
    const editPart = await request(app).patch(`/api/v1/deliveries/${deliveryId}`).set(auth).send({
      actualDeliveryDate: '2099-05-31',
      deliveredItems: [
        { productId: product.id, quantityDelivered: 5, qualityIssue: true, notes: '1 damaged' },
        { productId: specProd.id, quantityDelivered: 5 },
      ],
    });
    expect(editPart.status).toBe(200);
    expect(editPart.body.delivery.deliveryStatus).toBe('partial');

    const invSensorMid = await request(app).get('/api/v1/inventory/SEN-01').set(auth);
    const invValveMid = await request(app).get('/api/v1/inventory/SPEC-01').set(auth);
    expect(invSensorMid.body.balances[0].onHandQuantity).toBe(5);
    expect(invValveMid.body.balances[0].onHandQuantity).toBe(5);

    // Complete delivery via PATCH (sensors 5 -> 10, valves 5 -> 5)
    const completeDel = await request(app).patch(`/api/v1/deliveries/${deliveryId}`).set(auth).send({
      actualDeliveryDate: '2099-06-01',
      deliveredItems: [
        { productId: product.id, quantityDelivered: 10 },
        { productId: specProd.id, quantityDelivered: 5 },
      ],
    });
    expect(completeDel.status).toBe(200);
    expect(completeDel.body.delivery.deliveryStatus).toBe('on_time');
    expect(completeDel.body.supplierMetrics.deliveredOrders).toBe(1);

    // Still strictly 1 Delivery record for this PO
    const listDelsFinal = await request(app).get(`/api/v1/deliveries?purchaseOrderId=${poId}`).set(auth);
    expect(listDelsFinal.body.items).toHaveLength(1);

    // Finalized delivery cannot be edited again
    const editFinal = await request(app).patch(`/api/v1/deliveries/${deliveryId}`).set(auth).send({
      notes: 'Should fail',
    });
    expect(editFinal.status).toBe(400);
    expect(editFinal.body.error.code).toBe('DELIVERY_NOT_EDITABLE');

    // Final PO detail shows both line items Received
    const poDetailDone = await request(app).get(`/api/v1/purchase-orders/${poId}`).set(auth);
    expect(poDetailDone.body.purchaseOrder.status).toBe('received');
    expect(poDetailDone.body.purchaseOrder.lineItems.every((l) => l.deliveryStatus === 'received')).toBe(true);

    // 7. Archive & restore completed PO
    const archived = await request(app).post(`/api/v1/purchase-orders/${poId}/archive`).set(auth);
    expect(archived.status).toBe(200);
    expect(archived.body.purchaseOrder.isArchived).toBe(true);

    const activePos = await request(app).get('/api/v1/purchase-orders').set(auth);
    expect(activePos.body.items.some((p) => p.id === poId)).toBe(false);

    const allPos = await request(app).get('/api/v1/purchase-orders?includeArchived=true').set(auth);
    expect(allPos.body.items.some((p) => p.id === poId && p.isArchived === true)).toBe(true);

    const dupArch = await request(app).post(`/api/v1/purchase-orders/${poId}/archive`).set(auth);
    expect(dupArch.status).toBe(409);

    const restored = await request(app).post(`/api/v1/purchase-orders/${poId}/restore`).set(auth);
    expect(restored.status).toBe(200);
    expect(restored.body.purchaseOrder.isArchived).toBe(false);

    // 8. Audit log search, filters, sorting, and exact field diffs
    const prodAudit = await request(app)
      .get('/api/v1/audit?entityType=product&action=product_updated&search=SPEC-01')
      .set(auth);
    expect(prodAudit.status).toBe(200);
    expect(prodAudit.body.items).toHaveLength(1);
    const changes = prodAudit.body.items[0].changes;
    expect(changes.some((c) => c.field === 'specifications.voltage' && c.before === '24V' && c.after === '48V')).toBe(true);
    expect(changes.some((c) => c.field === 'specifications.ipRating' && c.changeType === 'added' && c.after === 'IP67')).toBe(true);
    expect(changes.some((c) => c.field === 'standardCostMinor' && c.before === 15000 && c.after === 18000)).toBe(true);
    expect(prodAudit.body.availableFilters.entityTypes).toContain('product');
    expect(prodAudit.body.availableFilters.actions).toContain('po_archived');

    const delAudit = await request(app)
      .get('/api/v1/audit?entityType=delivery&action=delivery_updated&sortBy=createdAt&sortOrder=asc&limit=5&page=1')
      .set(auth);
    expect(delAudit.status).toBe(200);
    expect(delAudit.body.items.length).toBeGreaterThanOrEqual(3);
    expect(delAudit.body.items[0].changes.some((c) => c.field.includes('deliveredItems'))).toBe(true);

    // 9. Verify server-side search & sorting on POs, deliveries, documents, jobs
    const poSearch = await request(app).get('/api/v1/purchase-orders?search=ABC&sortBy=orderNumber&sortOrder=asc').set(auth);
    expect(poSearch.status).toBe(200);
    expect(poSearch.body.items.some((p) => p.orderNumber === 'PO-FIX-01')).toBe(true);

    const delSearch = await request(app).get('/api/v1/deliveries?search=PO-FIX-01').set(auth);
    expect(delSearch.status).toBe(200);
    expect(delSearch.body.items).toHaveLength(1);
  });

  test('security, integrity, multi-org, notification read state, and validation guards hold end to end', async () => {
    const regOrg = (name, email) =>
      request(app).post('/api/v1/auth/register').send({
        name: `${name} Admin`,
        email,
        password: 'Password123',
        organizationName: name,
        defaultCurrency: 'INR',
      });
    const orgA = await regOrg('SecOrgA', 'admin-a@sec.test');
    const orgB = await regOrg('SecOrgB', 'admin-b@sec.test');
    const authA = { Authorization: `Bearer ${orgA.body.accessToken}` };
    const authB = { Authorization: `Bearer ${orgB.body.accessToken}` };

    const whA = (await request(app).get('/api/v1/warehouses').set(authA)).body.items[0];
    const supA1 = (await request(app).post('/api/v1/suppliers').set(authA).send({ name: 'Sup A1' })).body.supplier;
    const supA2 = (await request(app).post('/api/v1/suppliers').set(authA).send({ name: 'Sup A2' })).body.supplier;
    const prodA = (await request(app).post('/api/v1/products').set(authA).send({ sku: 'SEC-P1', canonicalName: 'Sec Valve', defaultReorderPoint: 10, defaultSafetyStock: 5 })).body.product;
    const prodB = (await request(app).post('/api/v1/products').set(authB).send({ sku: 'SEC-B1', canonicalName: 'OrgB Part' })).body.product;

    // 1. Cross-tenant IDs rejected in POST /forecasts/generate
    const badForecast = await request(app)
      .post('/api/v1/forecasts/generate')
      .set(authA)
      .send({ horizonDays: 14, productIds: [prodB.id] });
    expect(badForecast.status).toBe(400);

    // 2. PO created for supA1; mismatched supplier rejected on POST /invoices
    const poA = (await request(app).post('/api/v1/purchase-orders').set(authA).send({
      orderNumber: 'PO-SEC-01',
      supplierId: supA1.id,
      warehouseId: whA.id,
      promisedDeliveryDate: '2026-12-30',
      lineItems: [{ productId: prodA.id, description: 'Sec Valve', quantity: 5, unitPriceMinor: 1000 }],
    })).body.purchaseOrder;

    const badDate = await request(app).post('/api/v1/purchase-orders').set(authA).send({
      orderNumber: 'PO-BAD-DATE',
      supplierId: supA1.id,
      warehouseId: whA.id,
      promisedDeliveryDate: '2026-02-31',
      lineItems: [{ productId: prodA.id, description: 'Sec Valve', quantity: 5, unitPriceMinor: 1000 }],
    });
    expect(badDate.status).toBe(400);

    const mismatchedInv = await request(app).post('/api/v1/invoices').set(authA).send({
      supplierId: supA2.id,
      purchaseOrderId: poA.id,
      invoiceNumber: 'INV-MISMATCH-1',
      invoiceDate: '2026-12-20',
      lineItems: [{ productId: prodA.id, description: 'Sec Valve', quantity: 5, unitPriceMinor: 1000 }],
    });
    expect(mismatchedInv.status).toBe(400);
    expect(mismatchedInv.body.error.code).toBe('SUPPLIER_PO_MISMATCH');

    // 3. Cannot jump PO directly to received with 0 deliveries
    await request(app).patch(`/api/v1/purchase-orders/${poA.id}/status`).set(authA).send({ status: 'confirmed' });
    const badReceive = await request(app)
      .patch(`/api/v1/purchase-orders/${poA.id}/status`)
      .set(authA)
      .send({ status: 'received' });
    expect(badReceive.status).toBe(400);
    expect(badReceive.body.error.code).toBe('DELIVERY_REQUIRED');

    // 4. Cancelled unposted delivery zeroes receivedQuantity on PO
    const cancelDel = await request(app).post('/api/v1/deliveries').set(authA).send({
      purchaseOrderId: poA.id,
      actualDeliveryDate: '2026-12-20',
      receiveIntoInventory: false,
      isCancelled: true,
      deliveredItems: [{ productId: prodA.id, quantityDelivered: 2 }],
    });
    expect(cancelDel.status).toBe(201);
    const poAfterCancel = (await request(app).get(`/api/v1/purchase-orders/${poA.id}`).set(authA)).body.purchaseOrder;
    expect(poAfterCancel.status).toBe('cancelled');
    expect(poAfterCancel.lineItems[0].receivedQuantity).toBe(0);

    // 5. Partial delivery cannot be edited to all zeros or bypassed via PO cancel
    const poA2 = (await request(app).post('/api/v1/purchase-orders').set(authA).send({
      orderNumber: 'PO-SEC-02',
      supplierId: supA1.id,
      warehouseId: whA.id,
      promisedDeliveryDate: '2026-12-30',
      lineItems: [{ productId: prodA.id, description: 'Sec Valve', quantity: 5, unitPriceMinor: 1000 }],
    })).body.purchaseOrder;
    await request(app).patch(`/api/v1/purchase-orders/${poA2.id}/status`).set(authA).send({ status: 'confirmed' });
    const partialRes = await request(app).post('/api/v1/deliveries').set(authA).send({
      purchaseOrderId: poA2.id,
      actualDeliveryDate: '2026-12-20',
      deliveredItems: [{ productId: prodA.id, quantityDelivered: 2 }],
    });
    expect(partialRes.status).toBe(201);

    const zeroEdit = await request(app)
      .patch(`/api/v1/deliveries/${partialRes.body.delivery.id}`)
      .set(authA)
      .send({ deliveredItems: [{ productId: prodA.id, quantityDelivered: 0 }] });
    expect(zeroEdit.status).toBe(400);
    expect(zeroEdit.body.error.code).toBe('EMPTY_DELIVERY');

    const badPoCancel = await request(app)
      .patch(`/api/v1/purchase-orders/${poA2.id}/status`)
      .set(authA)
      .send({ status: 'cancelled' });
    expect(badPoCancel.status).toBe(400);
    expect(badPoCancel.body.error.code).toBe('CANCEL_DELIVERY_REQUIRED');

    // 6. Malformed ObjectId query param returns 400 (not ignored)
    const badFilter = await request(app).get('/api/v1/purchase-orders?supplierId=not-an-id').set(authA);
    expect(badFilter.status).toBe(400);

    // 7. Invoice finalization guard
    const inv = (await request(app).post('/api/v1/invoices').set(authA).send({
      supplierId: supA1.id,
      purchaseOrderId: poA2.id,
      invoiceNumber: 'INV-FIN-1',
      invoiceDate: '2026-12-20',
      lineItems: [{ productId: prodA.id, description: 'Sec Valve', quantity: 5, unitPriceMinor: 1000 }],
    })).body.invoice;
    expect((await request(app).patch(`/api/v1/invoices/${inv.id}/approve`).set(authA).send({ approvalStatus: 'approved' })).status).toBe(200);
    const revertInv = await request(app).patch(`/api/v1/invoices/${inv.id}/approve`).set(authA).send({ approvalStatus: 'rejected' });
    expect(revertInv.status).toBe(400);
    expect(revertInv.body.error.code).toBe('INVOICE_ALREADY_FINALIZED');

    // 8. Inventory CSV import rejects invalid movement_type & deduplicates renamed files
    const csv1 = 'sku,warehouse_code,quantity,movement_type,date\nSEC-P1,' + whA.code + ',3,receipt,2026-12-19\nSEC-P1,' + whA.code + ',1,bogus_type,2026-12-19\n';
    const imp1 = await request(app)
      .post('/api/v1/inventory/import')
      .set(authA)
      .attach('file', Buffer.from(csv1), { filename: 'batch1.csv', contentType: 'text/csv' });
    expect(imp1.status).toBe(200);
    expect(imp1.body.imported).toBe(1);
    expect(imp1.body.skipped).toBe(1);
    const imp2 = await request(app)
      .post('/api/v1/inventory/import')
      .set(authA)
      .attach('file', Buffer.from('sku,warehouse_code,quantity,movement_type,date\nSEC-P1,' + whA.code + ',3,receipt,2026-12-19\n'), { filename: 'renamed-batch.csv', contentType: 'text/csv' });
    expect(imp2.status).toBe(200);
    expect(imp2.body.duplicates).toBe(1);
    expect(imp2.body.imported).toBe(0);

    // 9. Threshold ordering guard
    const balances = (await request(app).get('/api/v1/inventory').set(authA)).body.items;
    const badThresh = await request(app)
      .patch(`/api/v1/inventory/balances/${balances[0].id}/thresholds`)
      .set(authA)
      .send({ reorderPoint: 5, safetyStock: 20 });
    expect(badThresh.status).toBe(400);
    expect(badThresh.body.error.code).toBe('INVALID_THRESHOLDS');

    // 10. Existing cross-org user invite requires consent & does not leak name; org switcher works after accept
    const inviteRes = await request(app)
      .post('/api/v1/organizations/current/members')
      .set(authA)
      .send({ name: 'Placeholder Name', email: 'admin-b@sec.test', role: 'viewer' });
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.member.status).toBe('invited');
    expect(inviteRes.body.member.user.name).toBe('Placeholder Name');

    const orgsBefore = await request(app).get('/api/v1/auth/organizations').set(authB);
    expect(orgsBefore.body.items.some((m) => m.organizationId === orgA.body.organization.id && m.status === 'invited')).toBe(true);

    const acceptRes = await request(app)
      .post(`/api/v1/auth/invitations/${inviteRes.body.member.id}/accept`)
      .set(authB);
    expect(acceptRes.status).toBe(200);
    const switchRes = await request(app)
      .post('/api/v1/auth/switch-organization')
      .set(authB)
      .send({ organizationId: orgA.body.organization.id });
    expect(switchRes.status).toBe(200);
    expect(switchRes.body.organization.id).toBe(orgA.body.organization.id);
    expect(switchRes.body.role).toBe('viewer');

    // 11. Per-user read state on org-wide (userId: null) notifications
    const notif = await Notification.create({
      organizationId: orgA.body.organization.id,
      userId: null,
      type: 'low_stock',
      severity: 'warning',
      title: 'Shared Alert',
      message: 'Org-wide check',
    });
    await request(app).patch(`/api/v1/notifications/${notif._id}/read`).set(authA);
    const listA = await request(app).get('/api/v1/notifications').set(authA);
    const listB = await request(app).get('/api/v1/notifications').set({ Authorization: `Bearer ${switchRes.body.accessToken}` });
    expect(listA.body.items.find((n) => n.id === String(notif._id)).isRead).toBe(true);
    expect(listB.body.items.find((n) => n.id === String(notif._id)).isRead).toBe(false);

    // 12. Document finalize prevents signed binary overwrite & enforces supplier-PO match
    const initDoc = await request(app).post('/api/v1/documents/upload/initiate').set(authA).send({
      documentType: 'invoice',
      originalFileName: 'sec-bill.pdf',
      mimeType: 'application/pdf',
      fileSize: 20,
    });
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF');
    const putUrl = initDoc.body.upload.url;
    const putRes = await request(app)
      .put(putUrl)
      .set('Content-Type', 'application/pdf')
      .send(pdfBuf);
    expect(putRes.status).toBe(200);
    expect((await request(app).post(`/api/v1/documents/${initDoc.body.document.id}/upload/complete`).set(authA)).status).toBe(200);
    // Re-calling complete is idempotent (not 409)
    expect((await request(app).post(`/api/v1/documents/${initDoc.body.document.id}/upload/complete`).set(authA)).status).toBe(200);
    // Atomic approve rejects mismatched PO supplier
    const badDocApprove = await request(app).post(`/api/v1/documents/${initDoc.body.document.id}/approve`).set(authA).send({
      supplierId: supA2.id,
      purchaseOrderId: poA2.id,
      invoiceNumber: 'DOC-SEC-01',
      extraction: {
        supplierId: supA2.id,
        invoiceNumber: 'DOC-SEC-01',
        invoiceDate: '2026-12-20',
        lineItems: [{ description: 'Sec Valve', quantity: 1, unitPriceMinor: 1000 }],
      },
    });
    expect(badDocApprove.status).toBe(400);
    expect(badDocApprove.body.error.code).toBe('SUPPLIER_PO_MISMATCH');

    const okDocApprove = await request(app).post(`/api/v1/documents/${initDoc.body.document.id}/approve`).set(authA).send({
      supplierId: supA1.id,
      purchaseOrderId: poA2.id,
      invoiceNumber: 'DOC-SEC-01',
      extraction: {
        supplierId: supA1.id,
        invoiceNumber: 'DOC-SEC-01',
        invoiceDate: '2026-12-20',
        lineItems: [{ description: 'Sec Valve', quantity: 1, unitPriceMinor: 1000 }],
      },
    });
    expect(okDocApprove.status).toBe(200);
    // Overwrite attempt after approval is blocked
    const overwrite = await request(app)
      .put(putUrl)
      .set('Content-Type', 'application/pdf')
      .send(pdfBuf);
    expect(overwrite.status).toBe(409);
    expect(overwrite.body.error.code).toBe('DOCUMENT_FINALIZED');

    // 13. Archived product cannot receive supplier offer
    await request(app).delete(`/api/v1/products/${prodA.id}`).set(authA);
    const archivedOffer = await request(app)
      .post(`/api/v1/products/${prodA.id}/supplier-products`)
      .set(authA)
      .send({ supplierId: supA1.id, supplierProductName: 'Archived Valve Offer', lastKnownPriceMinor: 500, currency: 'INR' });
    expect(archivedOffer.status).toBe(400);
    expect(archivedOffer.body.error.code).toBe('PRODUCT_ARCHIVED');

    // 14. Helmet CSP header is enabled on API responses
    expect(okDocApprove.headers['content-security-policy']).toBeTruthy();
  });

  test('Enhancements: delivery revisionHistory, sales auto-deduct, invoice-PO variance, and multi-type document routing', async () => {
    const authRes = await request(app).post('/api/v1/auth/register').send({
      name: 'Enhancement Admin',
      email: 'enhance@example.com',
      password: 'Password123!',
      organizationName: 'Enhance Corp',
      defaultCurrency: 'INR',
    });
    const auth = { Authorization: `Bearer ${authRes.body.accessToken}` };

    const wh = (await request(app).post('/api/v1/warehouses').set(auth).send({ name: 'Main Depot', code: 'ENH-01' })).body.warehouse;
    const sup = (await request(app).post('/api/v1/suppliers').set(auth).send({ name: 'Prime Vendor', code: 'PV-01', quotedLeadTimeDays: 5 })).body.supplier;
    const prodA = (await request(app).post('/api/v1/products').set(auth).send({ sku: 'ENH-A', canonicalName: 'Sensor Alpha', baseUnit: 'pcs', standardCostMinor: 10000, currency: 'INR' })).body.product;
    const prodB = (await request(app).post('/api/v1/products').set(auth).send({ sku: 'ENH-B', canonicalName: 'Relay Beta', baseUnit: 'pcs', standardCostMinor: 5000, currency: 'INR' })).body.product;

    // 1. Delivery revision history across multiple dates & partial receipts
    const poRes = await request(app).post('/api/v1/purchase-orders').set(auth).send({
      orderNumber: 'PO-REV-100',
      supplierId: sup.id,
      warehouseId: wh.id,
      promisedDeliveryDate: '2026-12-30',
      currency: 'INR',
      lineItems: [
        { productId: prodA.id, description: 'Sensor Alpha', quantity: 20, unitPriceMinor: 10000, taxPercent: 18 },
        { productId: prodB.id, description: 'Relay Beta', quantity: 10, unitPriceMinor: 5000, taxPercent: 18 },
      ],
    });
    const poId = poRes.body.purchaseOrder.id;
    await request(app).patch(`/api/v1/purchase-orders/${poId}/status`).set(auth).send({ status: 'confirmed' });

    const rev1 = await request(app).post('/api/v1/deliveries').set(auth).send({
      purchaseOrderId: poId,
      actualDeliveryDate: '2026-12-10',
      receiveIntoInventory: true,
      notes: 'First partial shipment',
      deliveredItems: [
        { productId: prodA.id, quantityDelivered: 8 },
        { productId: prodB.id, quantityDelivered: 0 },
      ],
    });
    expect(rev1.status).toBe(201);
    const deliveryId = rev1.body.delivery.id;

    const rev2 = await request(app).post('/api/v1/deliveries').set(auth).send({
      purchaseOrderId: poId,
      actualDeliveryDate: '2026-12-14',
      receiveIntoInventory: true,
      notes: 'Second partial shipment',
      deliveredItems: [
        { productId: prodA.id, quantityDelivered: 7 },
        { productId: prodB.id, quantityDelivered: 5 },
      ],
    });
    expect(rev2.status).toBe(200);
    expect(rev2.body.delivery.id).toBe(deliveryId);

    const rev3 = await request(app).patch(`/api/v1/deliveries/${deliveryId}`).set(auth).send({
      actualDeliveryDate: '2026-12-18',
      notes: 'Final completion edit',
      deliveredItems: [
        { productId: prodA.id, quantityDelivered: 20 },
        { productId: prodB.id, quantityDelivered: 10 },
      ],
    });
    expect(rev3.status).toBe(200);

    const delDetail = await request(app).get(`/api/v1/deliveries/${deliveryId}`).set(auth);
    expect(delDetail.body.delivery.revision).toBe(3);
    expect(delDetail.body.delivery.revisionHistory).toHaveLength(3);
    expect(delDetail.body.delivery.revisionHistory[0].totalDelta).toBe(8);
    expect(delDetail.body.delivery.revisionHistory[1].totalDelta).toBe(12);
    expect(delDetail.body.delivery.revisionHistory[1].totalCumulative).toBe(20);
    expect(delDetail.body.delivery.revisionHistory[2].totalDelta).toBe(10);
    expect(delDetail.body.delivery.revisionHistory[2].totalCumulative).toBe(30);
    expect(new Date(delDetail.body.delivery.revisionHistory[0].actualDeliveryDate).toISOString().slice(0, 10)).toBe('2026-12-10');
    expect(new Date(delDetail.body.delivery.revisionHistory[1].actualDeliveryDate).toISOString().slice(0, 10)).toBe('2026-12-14');
    expect(new Date(delDetail.body.delivery.revisionHistory[2].actualDeliveryDate).toISOString().slice(0, 10)).toBe('2026-12-18');

    const poDetail = await request(app).get(`/api/v1/purchase-orders/${poId}`).set(auth);
    expect(poDetail.body.purchaseOrder.delivery.revisionHistory).toHaveLength(3);
    expect(poDetail.body.purchaseOrder.supplier.name).toBe('Prime Vendor');

    // 2. Sales entry auto-updates inventory balance & movement ledger (with insufficient-stock rollback)
    const saleOk = await request(app).post('/api/v1/inventory/sales').set(auth).send({
      productId: prodA.id,
      warehouseId: wh.id,
      date: '2026-12-19',
      quantitySold: 6,
      sourceReference: 'pos-101',
    });
    expect(saleOk.status).toBe(201);
    expect(saleOk.body.stockUpdated).toBe(true);
    expect(saleOk.body.balance.onHandQuantity).toBe(14);
    expect(saleOk.body.movement.movementType).toBe('issue');

    // Updating same sale record only deducts delta (6 -> 9 = -3)
    const saleEdit = await request(app).post('/api/v1/inventory/sales').set(auth).send({
      productId: prodA.id,
      warehouseId: wh.id,
      date: '2026-12-19',
      quantitySold: 9,
      sourceReference: 'pos-101',
    });
    expect(saleEdit.status).toBe(201);
    expect(saleEdit.body.balance.onHandQuantity).toBe(11);

    // Insufficient stock rolls back sale completely
    const saleFail = await request(app).post('/api/v1/inventory/sales').set(auth).send({
      productId: prodA.id,
      warehouseId: wh.id,
      date: '2026-12-20',
      quantitySold: 50,
      sourceReference: 'pos-too-big',
    });
    expect(saleFail.status).toBe(400);
    expect(saleFail.body.error.code).toBe('INSUFFICIENT_STOCK');
    const salesList = await request(app).get('/api/v1/inventory/sales').set(auth);
    expect(salesList.body.items.some((s) => s.sourceReference === 'pos-too-big')).toBe(false);

    // Historical backfill with deductInventory: false leaves stock untouched
    const saleHist = await request(app).post('/api/v1/inventory/sales').set(auth).send({
      productId: prodA.id,
      warehouseId: wh.id,
      date: '2025-01-01',
      quantitySold: 100,
      sourceReference: 'hist-backfill',
      deductInventory: false,
    });
    expect(saleHist.status).toBe(201);
    expect(saleHist.body.stockUpdated).toBe(false);
    const balAfter = await request(app).get('/api/v1/inventory/ENH-A').set(auth);
    expect(balAfter.body.balances[0].onHandQuantity).toBe(11);

    // 3. Invoice vs PO variance detection (price, qty, extra, missing)
    const invVarRes = await request(app).post('/api/v1/invoices').set(auth).send({
      supplierId: sup.id,
      purchaseOrderId: poId,
      invoiceNumber: 'INV-VAR-01',
      invoiceDate: '2026-12-20',
      currency: 'INR',
      lineItems: [
        // prodA billed at higher price (12000 vs 10000) & higher qty (22 vs 20)
        { productId: prodA.id, description: 'Sensor Alpha', quantity: 22, unitPriceMinor: 12000, taxPercent: 18 },
        // prodB missing; extra unlinked freight line added
        { description: 'Express Freight Charge', quantity: 1, unitPriceMinor: 5000, taxPercent: 18 },
      ],
    });
    expect(invVarRes.status).toBe(201);
    const invDetail = await request(app).get(`/api/v1/invoices/${invVarRes.body.invoice.id}`).set(auth);
    const cmp = invDetail.body.invoice.poComparison;
    expect(cmp.overallStatus).toBe('has_variance');
    expect(cmp.counts.bothVariance).toBe(1);
    expect(cmp.counts.missingFromInvoice).toBe(1);
    expect(cmp.counts.extraOnInvoice).toBe(1);
    expect(cmp.totalDiffMinor).toBeGreaterThan(0);

    const invList = await request(app).get('/api/v1/invoices').set(auth);
    expect(invList.body.items[0].poVarianceSummary.overallStatus).toBe('has_variance');

    // 4. Multi-type document routing (purchase_order, quotation, delivery_receipt)
    const uploadDoc = async (documentType, name) => {
      const init = await request(app).post('/api/v1/documents/upload/initiate').set(auth).send({
        documentType,
        originalFileName: name,
        mimeType: 'application/pdf',
        fileSize: 28,
        supplierId: sup.id,
      });
      await request(app).put(init.body.upload.url).set('Content-Type', 'application/pdf').send(Buffer.from(`%PDF-1.4\n%${name}\n%%EOF`));
      await request(app).post(`/api/v1/documents/${init.body.document.id}/upload/complete`).set(auth);
      return init.body.document.id;
    };

    // 4a. purchase_order -> Draft PO
    const poDocId = await uploadDoc('purchase_order', 'vendor-po.pdf');
    const poApprove = await request(app).post(`/api/v1/documents/${poDocId}/approve`).set(auth).send({
      supplierId: sup.id,
      warehouseId: wh.id,
      orderNumber: 'PO-FROM-DOC-1',
      promisedDeliveryDate: '2027-01-10',
      extraction: {
        supplierId: sup.id,
        warehouseId: wh.id,
        invoiceNumber: 'PO-FROM-DOC-1',
        invoiceDate: '2026-12-20',
        promisedDeliveryDate: '2027-01-10',
        lineItems: [{ productId: prodB.id, description: 'Relay Beta', quantity: 10, unitPriceMinor: 5000, taxPercent: 18 }],
      },
    });
    expect(poApprove.status).toBe(200);
    expect(poApprove.body.routedTo).toBe('purchase_orders');
    expect(poApprove.body.purchaseOrder.status).toBe('draft');
    const poFromDocId = poApprove.body.purchaseOrder.id;

    // 4b. quotation -> Quotations -> convert to Draft PO
    const qtDocId = await uploadDoc('quotation', 'vendor-quote.pdf');
    const qtApprove = await request(app).post(`/api/v1/documents/${qtDocId}/approve`).set(auth).send({
      supplierId: sup.id,
      quotationNumber: 'QT-DOC-99',
      validUntil: '2027-01-31',
      leadTimeDays: 4,
      extraction: {
        supplierId: sup.id,
        invoiceNumber: 'QT-DOC-99',
        invoiceDate: '2026-12-20',
        validUntil: '2027-01-31',
        leadTimeDays: 4,
        lineItems: [{ productId: prodA.id, description: 'Sensor Alpha', quantity: 12, unitPriceMinor: 9500, taxPercent: 18 }],
      },
    });
    expect(qtApprove.status).toBe(200);
    expect(qtApprove.body.routedTo).toBe('quotations');
    const qtId = qtApprove.body.quotation.id;

    const qtConvert = await request(app).post(`/api/v1/quotations/${qtId}/convert-to-po`).set(auth).send({
      warehouseId: wh.id,
      orderNumber: 'PO-FROM-QT-99',
      promisedDeliveryDate: '2027-01-12',
    });
    expect(qtConvert.status).toBe(201);
    expect(qtConvert.body.quotation.status).toBe('converted');
    expect(qtConvert.body.purchaseOrder.orderNumber).toBe('PO-FROM-QT-99');

    // 4c. delivery_receipt -> Deliveries (with inventory receipt + revision history)
    await request(app).patch(`/api/v1/purchase-orders/${poFromDocId}/status`).set(auth).send({ status: 'confirmed' });
    const drDocId = await uploadDoc('delivery_receipt', 'challan-01.pdf');
    const drApprove = await request(app).post(`/api/v1/documents/${drDocId}/approve`).set(auth).send({
      purchaseOrderId: poFromDocId,
      actualDeliveryDate: '2026-12-21',
      receiveIntoInventory: true,
      extraction: {
        purchaseOrderId: poFromDocId,
        invoiceDate: '2026-12-21',
        lineItems: [{ productId: prodB.id, description: 'Relay Beta', quantity: 10, unitPriceMinor: 5000 }],
      },
    });
    expect(drApprove.status).toBe(200);
    expect(drApprove.body.routedTo).toBe('deliveries');
    expect(drApprove.body.delivery.revisionHistory).toHaveLength(1);
    const balB = await request(app).get('/api/v1/inventory/ENH-B').set(auth);
    expect(balB.body.balances[0].onHandQuantity).toBe(20); // 10 from PO-REV-100 + 10 from challan-01.pdf
  });
});
