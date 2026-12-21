import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import {
  createMovementSchema,
  objectIdSchema,
  paginationQuerySchema,
  PERMISSIONS,
  recordSalesEntrySchema,
  updateBalanceThresholdsSchema,
} from '@supplysense/contracts';
import { escapeRegExp, normalizeSku, startOfUtcDay } from '@supplysense/utils';
import { env } from '../../config/env.js';
import { withTransaction } from '../../database/connection.js';
import {
  InventoryBalance,
  InventoryMovement,
  Product,
  SalesHistory,
  Warehouse,
} from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { parseTabularBuffer } from '../../services/csvParser.service.js';
import { queueAlertEmail } from '../../services/notification.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validateFileMagicBytes } from '../../utils/fileValidation.js';
import { buildPaginatedResponse, resolveSort } from '../../utils/pagination.js';
import {
  applyStockMovementInSession,
  enrichBalances,
  getIncomingStockMap,
  recordInventoryMovement,
} from './inventory.service.js';

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxUploadBytes },
});

router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.INVENTORY_READ),
  asyncHandler(async (req, res) => {
    const activeProductIds = await Product.find({
      organizationId: req.tenant.organizationId,
      status: { $ne: 'archived' },
    })
      .select('_id')
      .lean();
    const filter = {
      organizationId: req.tenant.organizationId,
      productId: { $in: activeProductIds.map((p) => p._id) },
    };
    if (req.query.warehouseId) {
      if (!objectIdSchema.safeParse(req.query.warehouseId).success) {
        throw badRequest('Invalid warehouseId filter', 'INVALID_ID');
      }
      filter.warehouseId = req.query.warehouseId;
    }

    const [balances, incomingMap] = await Promise.all([
      InventoryBalance.find(filter)
        .populate('productId', 'sku canonicalName category baseUnit standardCostMinor currency defaultReorderPoint defaultSafetyStock defaultMaxStock status')
        .populate('warehouseId', 'name code location')
        .sort({ updatedAt: -1 })
        .lean(),
      getIncomingStockMap(req.tenant.organizationId),
    ]);

    let items = enrichBalances(
      balances.filter((b) => b.productId),
      incomingMap,
    );

    if (req.query.status) {
      const targetStatus = String(req.query.status);
      items = items.filter((item) => item.stockStatus === targetStatus);
    }
    if (req.query.search) {
      const term = String(req.query.search).trim().toLowerCase();
      items = items.filter(
        (item) =>
          item.product?.sku?.toLowerCase().includes(term) ||
          item.product?.canonicalName?.toLowerCase().includes(term) ||
          item.warehouse?.name?.toLowerCase().includes(term),
      );
    }

    const total = items.length;
    if (req.query.page !== undefined || req.query.limit !== undefined) {
      const page = Math.max(1, Number.parseInt(String(req.query.page || 1), 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || 25), 10) || 25));
      const paged = items.slice((page - 1) * limit, page * limit);
      return res.json(buildPaginatedResponse({ items: paged, total, page, limit }));
    }

    return res.json({ items });
  }),
);

router.get(
  '/alerts',
  requirePermission(PERMISSIONS.INVENTORY_READ),
  asyncHandler(async (req, res) => {
    const activeProductIds = await Product.find({
      organizationId: req.tenant.organizationId,
      status: { $ne: 'archived' },
    })
      .select('_id')
      .lean();
    const [balances, incomingMap] = await Promise.all([
      InventoryBalance.find({
        organizationId: req.tenant.organizationId,
        productId: { $in: activeProductIds.map((p) => p._id) },
      })
        .populate('productId', 'sku canonicalName category baseUnit standardCostMinor currency defaultReorderPoint defaultSafetyStock defaultMaxStock status')
        .populate('warehouseId', 'name code')
        .lean(),
      getIncomingStockMap(req.tenant.organizationId),
    ]);

    const enriched = enrichBalances(
      balances.filter((b) => b.productId),
      incomingMap,
    );

    const alertStatuses = new Set(['out_of_stock', 'critical', 'low', 'approaching_reorder', 'overstock']);
    const alerts = enriched.filter((item) => alertStatuses.has(item.stockStatus));
    const severityOrder = { out_of_stock: 0, critical: 1, low: 2, approaching_reorder: 3, overstock: 4 };
    alerts.sort((a, b) => (severityOrder[a.stockStatus] ?? 9) - (severityOrder[b.stockStatus] ?? 9));

    if (req.query.page !== undefined || req.query.limit !== undefined) {
      const page = Math.max(1, Number.parseInt(String(req.query.page || 1), 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || 25), 10) || 25));
      const paged = alerts.slice((page - 1) * limit, page * limit);
      return res.json(buildPaginatedResponse({ items: paged, total: alerts.length, page, limit }));
    }

    return res.json({ items: alerts });
  }),
);

router.get(
  '/movements',
  requirePermission(PERMISSIONS.INVENTORY_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search, sortBy, sortOrder } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.productId) {
      if (!objectIdSchema.safeParse(req.query.productId).success) {
        throw badRequest('Invalid productId filter', 'INVALID_ID');
      }
      filter.productId = req.query.productId;
    }
    if (req.query.warehouseId) {
      if (!objectIdSchema.safeParse(req.query.warehouseId).success) {
        throw badRequest('Invalid warehouseId filter', 'INVALID_ID');
      }
      filter.warehouseId = req.query.warehouseId;
    }
    if (search) {
      const rx = new RegExp(escapeRegExp(search), 'i');
      const [matchingProducts, matchingWarehouses] = await Promise.all([
        Product.find({
          organizationId: req.tenant.organizationId,
          $or: [{ sku: rx }, { canonicalName: rx }],
        })
          .select('_id')
          .lean(),
        Warehouse.find({
          organizationId: req.tenant.organizationId,
          $or: [{ name: rx }, { code: rx }],
        })
          .select('_id')
          .lean(),
      ]);
      filter.$or = [
        { movementType: rx },
        { notes: rx },
        { referenceType: rx },
        ...(matchingProducts.length > 0
          ? [{ productId: { $in: matchingProducts.map((p) => p._id) } }]
          : []),
        ...(matchingWarehouses.length > 0
          ? [{ warehouseId: { $in: matchingWarehouses.map((w) => w._id) } }]
          : []),
      ];
    }

    const sort = resolveSort(
      sortBy,
      sortOrder,
      ['occurredAt', 'movementType', 'quantity', 'resultingOnHand', 'createdAt'],
      { occurredAt: -1, createdAt: -1 },
    );

    const [items, total] = await Promise.all([
      InventoryMovement.find(filter)
        .populate('productId', 'sku canonicalName baseUnit')
        .populate('warehouseId', 'name code')
        .populate('createdByUserId', 'name email')
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      InventoryMovement.countDocuments(filter),
    ]);

    return res.json(
      buildPaginatedResponse({
        items: items.map((m) => ({
          ...m,
          id: String(m._id),
          product: m.productId ? { ...m.productId, id: String(m.productId._id) } : null,
          warehouse: m.warehouseId ? { ...m.warehouseId, id: String(m.warehouseId._id) } : null,
          createdBy: m.createdByUserId
            ? { name: m.createdByUserId.name, email: m.createdByUserId.email }
            : null,
        })),
        total,
        page,
        limit,
      }),
    );
  }),
);

router.post(
  '/movements',
  requirePermission(PERMISSIONS.INVENTORY_WRITE),
  validate(createMovementSchema),
  asyncHandler(async (req, res) => {
    const result = await recordInventoryMovement({
      organizationId: req.tenant.organizationId,
      createdByUserId: req.user.id,
      correlationId: req.correlationId,
      ...req.body,
    });
    return res.status(result.duplicate ? 200 : 201).json(result);
  }),
);

router.patch(
  '/balances/:id/thresholds',
  requirePermission(PERMISSIONS.INVENTORY_WRITE),
  validate(updateBalanceThresholdsSchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid balance ID');
    const existing = await InventoryBalance.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    })
      .populate('productId', 'sku')
      .populate('warehouseId', 'code')
      .lean();
    if (!existing) throw notFound('Inventory balance not found');

    const nextRop = req.body.reorderPoint !== undefined ? req.body.reorderPoint : existing.reorderPoint;
    const nextSs = req.body.safetyStock !== undefined ? req.body.safetyStock : existing.safetyStock;
    const nextMax = req.body.maxStockLevel !== undefined ? req.body.maxStockLevel : existing.maxStockLevel;
    if (nextSs !== null && nextSs !== undefined && nextRop !== null && nextRop !== undefined && nextSs > nextRop) {
      throw badRequest('Safety stock cannot exceed reorder point', 'INVALID_THRESHOLDS');
    }
    if (nextMax !== null && nextMax !== undefined && nextRop !== null && nextRop !== undefined && nextRop > nextMax) {
      throw badRequest('Reorder point cannot exceed max stock level', 'INVALID_THRESHOLDS');
    }

    const balance = await InventoryBalance.findOneAndUpdate(
      { _id: req.params.id, organizationId: req.tenant.organizationId },
      { $set: req.body },
      { new: true },
    ).lean();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'inventory_balance',
      entityId: String(balance._id),
      action: 'thresholds_updated',
      beforeState: {
        sku: existing.productId?.sku || null,
        warehouse: existing.warehouseId?.code || null,
        reorderPoint: existing.reorderPoint,
        safetyStock: existing.safetyStock,
        maxStockLevel: existing.maxStockLevel ?? null,
      },
      afterState: {
        sku: existing.productId?.sku || null,
        warehouse: existing.warehouseId?.code || null,
        reorderPoint: balance.reorderPoint,
        safetyStock: balance.safetyStock,
        maxStockLevel: balance.maxStockLevel ?? null,
      },
      correlationId: req.correlationId,
    });

    return res.json({ balance: { ...balance, id: String(balance._id) } });
  }),
);

router.post(
  '/import',
  requirePermission(PERMISSIONS.INVENTORY_IMPORT),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw badRequest('Please upload a CSV or XLSX file under field name "file"');
    const lowerName = String(req.file.originalname || '').toLowerCase();
    const isXlsx = lowerName.endsWith('.xlsx');
    if (!isXlsx && !lowerName.endsWith('.csv')) {
      throw badRequest('Only .csv and .xlsx files are accepted', 'INVALID_FILE_TYPE');
    }
    const importMime = isXlsx
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv';
    const sigCheck = validateFileMagicBytes(req.file.buffer, importMime);
    if (!sigCheck.valid) {
      throw badRequest(sigCheck.reason || 'Invalid file content signature', 'INVALID_FILE_SIGNATURE');
    }
    const rows = await parseTabularBuffer(
      req.file.buffer,
      req.file.originalname,
      importMime,
    );

    const [products, warehouses] = await Promise.all([
      Product.find({ organizationId: req.tenant.organizationId }).select('sku').lean(),
      Warehouse.find({ organizationId: req.tenant.organizationId }).select('code name').lean(),
    ]);

    const productBySku = new Map(products.map((p) => [normalizeSku(p.sku), p._id]));
    const warehouseByCode = new Map(warehouses.map((w) => [normalizeSku(w.code), w._id]));
    const warehouseByName = new Map(warehouses.map((w) => [w.name.toLowerCase(), w._id]));

    let imported = 0;
    let duplicates = 0;
    let skipped = 0;
    const errors = [];

    const allowedMovementTypes = ['receipt', 'issue', 'adjustment_in', 'adjustment_out', 'reserve', 'release'];
    const rowHashCounts = new Map();
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const rowNum = i + 2;
      const sku = normalizeSku(row.sku || row.product_sku || '');
      const whKey = String(row.warehouse_code || row.warehouse || '').trim();
      const qtyRaw = row.quantity ?? row.qty ?? row.on_hand ?? '';
      const qty = Number(qtyRaw);
      const movementType = String(row.movement_type || 'receipt').trim().toLowerCase();

      const productId = productBySku.get(sku);
      const warehouseId =
        warehouseByCode.get(normalizeSku(whKey)) || warehouseByName.get(whKey.toLowerCase());

      if (!productId) {
        errors.push({ row: rowNum, message: `Unknown SKU: ${sku || '(empty)'}` });
        skipped += 1;
        continue;
      }
      if (!warehouseId) {
        errors.push({ row: rowNum, message: `Unknown warehouse: ${whKey || '(empty)'}` });
        skipped += 1;
        continue;
      }
      if (!allowedMovementTypes.includes(movementType)) {
        errors.push({
          row: rowNum,
          message: `Invalid movement_type "${movementType}". Expected one of: ${allowedMovementTypes.join(', ')}`,
        });
        skipped += 1;
        continue;
      }
      if (String(qtyRaw).trim() === '' || !Number.isFinite(qty) || qty <= 0) {
        errors.push({ row: rowNum, message: `Invalid quantity: ${qtyRaw}` });
        skipped += 1;
        continue;
      }

      const occurredAt = row.date ? new Date(row.date) : new Date();
      if (Number.isNaN(occurredAt.getTime())) {
        errors.push({ row: rowNum, message: `Invalid date format: ${row.date}` });
        skipped += 1;
        continue;
      }

      const rowDateKey = row.date ? String(row.date).trim() : occurredAt.toISOString().slice(0, 10);
      const contentFingerprint = crypto
        .createHash('sha256')
        .update([req.tenant.organizationId, sku, String(warehouseId), movementType, String(qty), rowDateKey, String(row.notes || '').trim()].join('|'))
        .digest('hex')
        .slice(0, 24);
      const seenCount = rowHashCounts.get(contentFingerprint) || 0;
      rowHashCounts.set(contentFingerprint, seenCount + 1);
      const idempotencyKey =
        (row.idempotency_key && String(row.idempotency_key).trim()) ||
        `csv-inv-${contentFingerprint}-${seenCount}`;

      try {
        const result = await recordInventoryMovement({
          organizationId: req.tenant.organizationId,
          warehouseId: String(warehouseId),
          productId: String(productId),
          movementType,
          quantity: qty,
          referenceType: 'import',
          referenceId: req.file.originalname,
          idempotencyKey,
          notes: row.notes || 'Imported from CSV/XLSX',
          createdByUserId: req.user.id,
          occurredAt,
          correlationId: req.correlationId,
        });
        if (result.duplicate) duplicates += 1;
        else imported += 1;
      } catch (err) {
        errors.push({ row: rowNum, message: err.message });
        skipped += 1;
      }
    }

    return res.json({
      totalRows: rows.length,
      imported,
      duplicates,
      skipped,
      errors: errors.slice(0, 50),
    });
  }),
);

router.get(
  '/sales',
  requirePermission(PERMISSIONS.SALES_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search, sortBy, sortOrder } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.productId) {
      if (!objectIdSchema.safeParse(req.query.productId).success) {
        throw badRequest('Invalid productId filter', 'INVALID_ID');
      }
      filter.productId = req.query.productId;
    }
    if (req.query.warehouseId) {
      if (!objectIdSchema.safeParse(req.query.warehouseId).success) {
        throw badRequest('Invalid warehouseId filter', 'INVALID_ID');
      }
      filter.warehouseId = req.query.warehouseId;
    }
    if (search) {
      const rx = new RegExp(escapeRegExp(search), 'i');
      const [matchingProducts, matchingWarehouses] = await Promise.all([
        Product.find({
          organizationId: req.tenant.organizationId,
          $or: [{ sku: rx }, { canonicalName: rx }],
        })
          .select('_id')
          .lean(),
        Warehouse.find({
          organizationId: req.tenant.organizationId,
          $or: [{ name: rx }, { code: rx }],
        })
          .select('_id')
          .lean(),
      ]);
      filter.$or = [
        { sourceReference: rx },
        { availabilityStatus: rx },
        ...(matchingProducts.length > 0
          ? [{ productId: { $in: matchingProducts.map((p) => p._id) } }]
          : []),
        ...(matchingWarehouses.length > 0
          ? [{ warehouseId: { $in: matchingWarehouses.map((w) => w._id) } }]
          : []),
      ];
    }

    const sort = resolveSort(
      sortBy,
      sortOrder,
      ['date', 'quantitySold', 'availabilityStatus', 'sourceReference', 'createdAt'],
      { date: -1 },
    );

    const [items, total] = await Promise.all([
      SalesHistory.find(filter)
        .populate('productId', 'sku canonicalName baseUnit')
        .populate('warehouseId', 'name code')
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      SalesHistory.countDocuments(filter),
    ]);

    return res.json(
      buildPaginatedResponse({
        items: items.map((s) => ({
          ...s,
          id: String(s._id),
          product: s.productId ? { ...s.productId, id: String(s.productId._id) } : null,
          warehouse: s.warehouseId ? { ...s.warehouseId, id: String(s.warehouseId._id) } : null,
        })),
        total,
        page,
        limit,
      }),
    );
  }),
);

router.post(
  '/sales',
  requirePermission(PERMISSIONS.SALES_IMPORT),
  validate(recordSalesEntrySchema),
  asyncHandler(async (req, res) => {
    const [product, warehouse] = await Promise.all([
      Product.findOne({ _id: req.body.productId, organizationId: req.tenant.organizationId }).lean(),
      Warehouse.findOne({ _id: req.body.warehouseId, organizationId: req.tenant.organizationId }).lean(),
    ]);
    if (!product) throw notFound('Product not found in organization');
    if (product.status === 'archived') {
      throw badRequest(`Cannot record sales for archived product ${product.sku}`, 'PRODUCT_ARCHIVED');
    }
    if (!warehouse) throw notFound('Warehouse not found in organization');
    if (warehouse.status === 'archived') {
      throw badRequest(`Cannot record sales for archived warehouse ${warehouse.code}`, 'WAREHOUSE_ARCHIVED');
    }

    const dateUtc = startOfUtcDay(req.body.date);
    const shouldDeduct = req.body.deductInventory !== false;

    const result = await withTransaction(async (session) => {
      const existing = await SalesHistory.findOne({
        organizationId: req.tenant.organizationId,
        warehouseId: warehouse._id,
        productId: product._id,
        date: dateUtc,
        sourceReference: req.body.sourceReference,
      }).session(session);

      const prevInventoryDeducted = Boolean(existing?.inventoryDeducted);
      const prevDeductedQty = prevInventoryDeducted
        ? Number(existing.lastDeductedQuantity || 0)
        : 0;
      const nextQty = Number(req.body.quantitySold);

      let entry;
      if (existing) {
        existing.quantitySold = nextQty;
        existing.availabilityStatus = req.body.availabilityStatus;
        entry = existing;
      } else {
        const [created] = await SalesHistory.create(
          [
            {
              organizationId: req.tenant.organizationId,
              warehouseId: warehouse._id,
              productId: product._id,
              date: dateUtc,
              sourceReference: req.body.sourceReference,
              quantitySold: nextQty,
              availabilityStatus: req.body.availabilityStatus,
              inventoryDeducted: false,
              lastDeductedQuantity: 0,
            },
          ],
          { session },
        );
        entry = created;
      }

      let movement = null;
      let balance = null;
      let pendingEmailAlert = null;
      let stockUpdated = false;

      if (shouldDeduct) {
        const delta = Number((nextQty - prevDeductedQty).toFixed(4));
        if (Math.abs(delta) > 1e-6) {
          const isIssue = delta > 0;
          const mvResult = await applyStockMovementInSession(
            {
              organizationId: req.tenant.organizationId,
              warehouseId: String(warehouse._id),
              productId: String(product._id),
              movementType: isIssue ? 'issue' : 'adjustment_in',
              quantity: Math.abs(delta),
              referenceType: 'sales_order',
              referenceId: String(entry._id),
              idempotencyKey: `sales-${entry._id}-${nextQty}-${crypto.randomUUID().slice(0, 6)}`,
              notes: isIssue
                ? `Auto-deducted from sales entry (${req.body.sourceReference}: ${prevDeductedQty} → ${nextQty})`
                : `Sales entry quantity reduced (${req.body.sourceReference}: ${prevDeductedQty} → ${nextQty})`,
              createdByUserId: req.user.id,
              occurredAt: dateUtc,
              correlationId: req.correlationId,
            },
            session,
          );
          movement = mvResult.movement;
          balance = mvResult.balance;
          pendingEmailAlert = mvResult.pendingEmailAlert || null;
          stockUpdated = true;
        }
        entry.inventoryDeducted = nextQty > 0 || prevDeductedQty > 0;
        entry.lastDeductedQuantity = nextQty;
      }

      await entry.save({ session });

      await recordAuditLog(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          entityType: 'sales_history',
          entityId: String(entry._id),
          action: existing ? 'sales_entry_updated' : 'sales_entry_recorded',
          beforeState: existing ? { quantitySold: prevDeductedQty, inventoryDeducted: prevInventoryDeducted } : null,
          afterState: {
            sku: product.sku,
            warehouse: warehouse.code,
            date: req.body.date,
            quantitySold: nextQty,
            deductInventory: shouldDeduct,
            stockUpdated,
          },
          correlationId: req.correlationId,
        },
        session,
      );

      return { entry: entry.toObject(), movement, balance, stockUpdated, pendingEmailAlert };
    });

    if (result.pendingEmailAlert) {
      await queueAlertEmail(result.pendingEmailAlert);
    }

    return res.status(201).json({
      entry: { ...result.entry, id: String(result.entry._id) },
      stockUpdated: result.stockUpdated,
      ...(result.movement ? { movement: { ...result.movement, id: String(result.movement._id) } } : {}),
      ...(result.balance ? { balance: result.balance } : {}),
    });
  }),
);

router.post(
  '/sales/import',
  requirePermission(PERMISSIONS.SALES_IMPORT),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw badRequest('Please upload a CSV or XLSX file under field name "file"');
    const lowerName = String(req.file.originalname || '').toLowerCase();
    const isXlsx = lowerName.endsWith('.xlsx');
    if (!isXlsx && !lowerName.endsWith('.csv')) {
      throw badRequest('Only .csv and .xlsx files are accepted', 'INVALID_FILE_TYPE');
    }
    const importMime = isXlsx
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv';
    const sigCheck = validateFileMagicBytes(req.file.buffer, importMime);
    if (!sigCheck.valid) {
      throw badRequest(sigCheck.reason || 'Invalid file content signature', 'INVALID_FILE_SIGNATURE');
    }
    const rows = await parseTabularBuffer(
      req.file.buffer,
      req.file.originalname,
      importMime,
    );

    const [products, warehouses] = await Promise.all([
      Product.find({ organizationId: req.tenant.organizationId }).select('sku').lean(),
      Warehouse.find({ organizationId: req.tenant.organizationId }).select('code name').lean(),
    ]);

    const productBySku = new Map(products.map((p) => [normalizeSku(p.sku), p._id]));
    const warehouseByCode = new Map(warehouses.map((w) => [normalizeSku(w.code), w._id]));
    const warehouseByName = new Map(warehouses.map((w) => [w.name.toLowerCase(), w._id]));

    let imported = 0;
    let skipped = 0;
    const errors = [];

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const rowNum = i + 2;
      const sku = normalizeSku(row.sku || row.product_sku || '');
      const whKey = String(row.warehouse_code || row.warehouse || '').trim();
      const qtyRaw = row.quantity_sold ?? row.quantity ?? row.qty ?? '';
      const qty = Number(qtyRaw);
      const dateStr = row.date || '';
      const availability = String(row.availability_status || 'available').toLowerCase();

      const productId = productBySku.get(sku);
      const warehouseId =
        warehouseByCode.get(normalizeSku(whKey)) || warehouseByName.get(whKey.toLowerCase());

      if (!productId || !warehouseId || String(qtyRaw).trim() === '' || !Number.isFinite(qty) || qty < 0 || !dateStr) {
        errors.push({ row: rowNum, message: `Invalid sales row (SKU=${sku}, warehouse=${whKey}, date=${dateStr}, qty=${qtyRaw})` });
        skipped += 1;
        continue;
      }

      let dateUtc;
      try {
        dateUtc = startOfUtcDay(dateStr);
      } catch {
        errors.push({ row: rowNum, message: `Invalid date format: ${dateStr}` });
        skipped += 1;
        continue;
      }

      if (!['available', 'stockout', 'unknown'].includes(availability)) {
        errors.push({
          row: rowNum,
          message: `Invalid availability_status "${availability}". Expected one of: available, stockout, unknown`,
        });
        skipped += 1;
        continue;
      }

      await SalesHistory.findOneAndUpdate(
        {
          organizationId: req.tenant.organizationId,
          warehouseId,
          productId,
          date: dateUtc,
          sourceReference: row.source_reference || req.file.originalname,
        },
        {
          $set: {
            quantitySold: qty,
            availabilityStatus: availability,
          },
        },
        { upsert: true, new: true },
      );
      imported += 1;
    }

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'sales_history',
      entityId: String(req.tenant.organizationId),
      action: 'sales_imported',
      afterState: { fileName: req.file.originalname, totalRows: rows.length, imported, skipped },
      correlationId: req.correlationId,
    });

    return res.json({
      totalRows: rows.length,
      imported,
      skipped,
      errors: errors.slice(0, 50),
    });
  }),
);

router.get(
  '/:sku',
  requirePermission(PERMISSIONS.INVENTORY_READ),
  asyncHandler(async (req, res) => {
    const sku = normalizeSku(req.params.sku);
    const product = await Product.findOne({
      organizationId: req.tenant.organizationId,
      sku,
    }).lean();
    if (!product) throw notFound(`Product with SKU ${sku} not found`);

    const [balances, incomingMap, movements] = await Promise.all([
      InventoryBalance.find({
        organizationId: req.tenant.organizationId,
        productId: product._id,
      })
        .populate('productId', 'sku canonicalName category baseUnit standardCostMinor currency defaultReorderPoint defaultSafetyStock defaultMaxStock')
        .populate('warehouseId', 'name code location')
        .lean(),
      getIncomingStockMap(req.tenant.organizationId),
      InventoryMovement.find({
        organizationId: req.tenant.organizationId,
        productId: product._id,
      })
        .populate('warehouseId', 'name code')
        .sort({ occurredAt: -1 })
        .limit(20)
        .lean(),
    ]);

    return res.json({
      product: { ...product, id: String(product._id) },
      balances: enrichBalances(balances, incomingMap),
      recentMovements: movements.map((m) => ({ ...m, id: String(m._id) })),
    });
  }),
);

export default router;
