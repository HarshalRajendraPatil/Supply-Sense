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
import { normalizeSku, startOfUtcDay } from '@supplysense/utils';
import { env } from '../../config/env.js';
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
import { parseTabularBuffer } from '../../services/csvParser.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse } from '../../utils/pagination.js';
import {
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
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.warehouseId && objectIdSchema.safeParse(req.query.warehouseId).success) {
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
      balances.filter((b) => b.productId && b.productId.status !== 'archived'),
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

    return res.json({ items });
  }),
);

router.get(
  '/alerts',
  requirePermission(PERMISSIONS.INVENTORY_READ),
  asyncHandler(async (req, res) => {
    const [balances, incomingMap] = await Promise.all([
      InventoryBalance.find({ organizationId: req.tenant.organizationId })
        .populate('productId', 'sku canonicalName category baseUnit standardCostMinor currency defaultReorderPoint defaultSafetyStock defaultMaxStock status')
        .populate('warehouseId', 'name code')
        .lean(),
      getIncomingStockMap(req.tenant.organizationId),
    ]);

    const enriched = enrichBalances(
      balances.filter((b) => b.productId && b.productId.status !== 'archived'),
      incomingMap,
    );

    const alertStatuses = new Set(['out_of_stock', 'critical', 'low', 'approaching_reorder', 'overstock']);
    const alerts = enriched.filter((item) => alertStatuses.has(item.stockStatus));
    const severityOrder = { out_of_stock: 0, critical: 1, low: 2, approaching_reorder: 3, overstock: 4 };
    alerts.sort((a, b) => (severityOrder[a.stockStatus] ?? 9) - (severityOrder[b.stockStatus] ?? 9));

    return res.json({ items: alerts });
  }),
);

router.get(
  '/movements',
  requirePermission(PERMISSIONS.INVENTORY_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.productId && objectIdSchema.safeParse(req.query.productId).success) {
      filter.productId = req.query.productId;
    }
    if (req.query.warehouseId && objectIdSchema.safeParse(req.query.warehouseId).success) {
      filter.warehouseId = req.query.warehouseId;
    }

    const [items, total] = await Promise.all([
      InventoryMovement.find(filter)
        .populate('productId', 'sku canonicalName baseUnit')
        .populate('warehouseId', 'name code')
        .populate('createdByUserId', 'name email')
        .sort({ occurredAt: -1, createdAt: -1 })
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
    const balance = await InventoryBalance.findOneAndUpdate(
      { _id: req.params.id, organizationId: req.tenant.organizationId },
      { $set: req.body },
      { new: true },
    ).lean();
    if (!balance) throw notFound('Inventory balance not found');
    return res.json({ balance: { ...balance, id: String(balance._id) } });
  }),
);

router.post(
  '/import',
  requirePermission(PERMISSIONS.INVENTORY_IMPORT),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw badRequest('Please upload a CSV or XLSX file under field name "file"');
    const rows = await parseTabularBuffer(
      req.file.buffer,
      req.file.originalname,
      req.file.mimetype,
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

      const idempotencyKey =
        row.idempotency_key ||
        `csv-inv-${req.file.originalname}-${rowNum}-${sku}-${whKey}-${qty}-${row.date || ''}`;

      try {
        const result = await recordInventoryMovement({
          organizationId: req.tenant.organizationId,
          warehouseId: String(warehouseId),
          productId: String(productId),
          movementType: ['receipt', 'issue', 'adjustment_in', 'adjustment_out', 'reserve', 'release'].includes(movementType)
            ? movementType
            : 'receipt',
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
    const { page, limit } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.productId && objectIdSchema.safeParse(req.query.productId).success) {
      filter.productId = req.query.productId;
    }
    if (req.query.warehouseId && objectIdSchema.safeParse(req.query.warehouseId).success) {
      filter.warehouseId = req.query.warehouseId;
    }

    const [items, total] = await Promise.all([
      SalesHistory.find(filter)
        .populate('productId', 'sku canonicalName baseUnit')
        .populate('warehouseId', 'name code')
        .sort({ date: -1 })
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
    if (!warehouse) throw notFound('Warehouse not found in organization');

    const dateUtc = startOfUtcDay(req.body.date);
    const entry = await SalesHistory.findOneAndUpdate(
      {
        organizationId: req.tenant.organizationId,
        warehouseId: warehouse._id,
        productId: product._id,
        date: dateUtc,
        sourceReference: req.body.sourceReference,
      },
      {
        $set: {
          quantitySold: req.body.quantitySold,
          availabilityStatus: req.body.availabilityStatus,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();

    return res.status(201).json({ entry: { ...entry, id: String(entry._id) } });
  }),
);

router.post(
  '/sales/import',
  requirePermission(PERMISSIONS.SALES_IMPORT),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw badRequest('Please upload a CSV or XLSX file under field name "file"');
    const rows = await parseTabularBuffer(
      req.file.buffer,
      req.file.originalname,
      req.file.mimetype,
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
            availabilityStatus: ['available', 'stockout', 'unknown'].includes(availability)
              ? availability
              : 'available',
          },
        },
        { upsert: true, new: true },
      );
      imported += 1;
    }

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
