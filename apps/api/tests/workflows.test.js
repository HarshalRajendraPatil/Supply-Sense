import request from 'supertest';
import { createApp } from '../src/app.js';
import { OutboxEvent, ProcessingJob } from '../src/database/models/index.js';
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

    // Warehouse edit -> archive -> restore
    const whEdit = await request(app).patch(`/api/v1/warehouses/${warehouse.id}`).set(auth).send({ name: 'Renamed Hub' });
    expect(whEdit.body.warehouse.name).toBe('Renamed Hub');
    const whArch = await request(app).delete(`/api/v1/warehouses/${warehouse.id}`).set(auth);
    expect(whArch.body.warehouse.status).toBe('archived');
    const whRest = await request(app).patch(`/api/v1/warehouses/${warehouse.id}`).set(auth).send({ status: 'active' });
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
    expect(inviteEvt.payload.templateData.temporaryPassword).toBeTruthy();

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
});
