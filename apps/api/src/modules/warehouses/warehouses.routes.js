import express from 'express';
import {
  createWarehouseSchema,
  objectIdSchema,
  PERMISSIONS,
  updateWarehouseSchema,
} from '@supplysense/contracts';
import { normalizeSku } from '@supplysense/utils';
import { withTransaction } from '../../database/connection.js';
import { InventoryBalance, PurchaseOrder, Warehouse } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { badRequest, conflict, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.WAREHOUSES_READ),
  asyncHandler(async (req, res) => {
    const includeArchived = req.query.includeArchived === 'true';
    const filter = { organizationId: req.tenant.organizationId };
    if (!includeArchived) filter.status = 'active';
    const items = await Warehouse.find(filter).sort({ isDefault: -1, name: 1 }).lean();
    return res.json({ items: items.map((w) => ({ ...w, id: String(w._id) })) });
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.WAREHOUSES_WRITE),
  validate(createWarehouseSchema),
  asyncHandler(async (req, res) => {
    const code = normalizeSku(
      req.body.code || req.body.name.slice(0, 10).replace(/[^a-zA-Z0-9]/g, '') || 'WH',
    );
    const warehouse = await withTransaction(async (session) => {
      if (req.body.isDefault) {
        await Warehouse.updateMany(
          { organizationId: req.tenant.organizationId },
          { $set: { isDefault: false } },
          { session },
        );
      }

      const [created] = await Warehouse.create(
        [
          {
            organizationId: req.tenant.organizationId,
            name: req.body.name,
            code,
            location: req.body.location,
            capacityUnits: req.body.capacityUnits,
            isDefault: req.body.isDefault,
          },
        ],
        { session },
      );

      await recordAuditLog(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          entityType: 'warehouse',
          entityId: String(created._id),
          action: 'warehouse_created',
          afterState: { name: created.name, code: created.code },
          correlationId: req.correlationId,
        },
        session,
      );

      return created;
    });

    return res.status(201).json({ warehouse: { ...warehouse.toObject(), id: String(warehouse._id) } });
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.WAREHOUSES_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid warehouse ID');
    const warehouse = await Warehouse.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!warehouse) throw notFound('Warehouse not found');
    return res.json({ warehouse: { ...warehouse, id: String(warehouse._id) } });
  }),
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.WAREHOUSES_WRITE),
  validate(updateWarehouseSchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid warehouse ID');
    const warehouse = await withTransaction(async (session) => {
      const doc = await Warehouse.findOne({
        _id: req.params.id,
        organizationId: req.tenant.organizationId,
      }).session(session);
      if (!doc) throw notFound('Warehouse not found');

      const nextStatus = req.body.status !== undefined ? req.body.status : doc.status;
      const nextIsDefault = req.body.isDefault !== undefined ? req.body.isDefault : doc.isDefault;
      if (nextStatus === 'archived' && nextIsDefault) {
        throw badRequest('An archived warehouse cannot be set as default', 'INVALID_WAREHOUSE_STATE');
      }

      const pickWarehouseAudit = (w) => ({
        name: w.name,
        code: w.code,
        location: w.location,
        capacityUnits: w.capacityUnits,
        isDefault: w.isDefault,
        status: w.status,
      });
      const beforeState = pickWarehouseAudit(doc);
      if (req.body.isDefault === true) {
        await Warehouse.updateMany(
          { organizationId: req.tenant.organizationId, _id: { $ne: doc._id } },
          { $set: { isDefault: false } },
          { session },
        );
      }
      Object.assign(doc, {
        ...(req.body.name !== undefined ? { name: req.body.name } : {}),
        ...(req.body.code !== undefined ? { code: normalizeSku(req.body.code) } : {}),
        ...(req.body.location !== undefined ? { location: req.body.location } : {}),
        ...(req.body.capacityUnits !== undefined ? { capacityUnits: req.body.capacityUnits } : {}),
        ...(req.body.isDefault !== undefined ? { isDefault: req.body.isDefault } : {}),
        ...(req.body.status !== undefined ? { status: req.body.status } : {}),
      });
      await doc.save({ session });

      await recordAuditLog(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          entityType: 'warehouse',
          entityId: String(doc._id),
          action: 'warehouse_updated',
          beforeState,
          afterState: pickWarehouseAudit(doc),
          correlationId: req.correlationId,
        },
        session,
      );

      return doc;
    });

    return res.json({ warehouse: { ...warehouse.toObject(), id: String(warehouse._id) } });
  }),
);

router.delete(
  '/:id',
  requirePermission(PERMISSIONS.WAREHOUSES_WRITE),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid warehouse ID');
    const existing = await Warehouse.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    });
    if (!existing) throw notFound('Warehouse not found');
    if (existing.status === 'archived') {
      throw conflict('Warehouse is already archived', 'ALREADY_ARCHIVED');
    }

    const [activeStock, openPos] = await Promise.all([
      InventoryBalance.countDocuments({
        organizationId: req.tenant.organizationId,
        warehouseId: existing._id,
        onHandQuantity: { $gt: 0 },
      }),
      PurchaseOrder.countDocuments({
        organizationId: req.tenant.organizationId,
        warehouseId: existing._id,
        status: { $in: ['draft', 'sent', 'confirmed', 'partially_received'] },
      }),
    ]);
    if (activeStock > 0) {
      throw badRequest('Cannot archive a warehouse with positive on-hand inventory', 'WAREHOUSE_HAS_STOCK');
    }
    if (openPos > 0) {
      throw badRequest('Cannot archive a warehouse with open purchase orders', 'WAREHOUSE_HAS_OPEN_POS');
    }

    const beforeState = { name: existing.name, code: existing.code, status: existing.status, isDefault: existing.isDefault };
    existing.status = 'archived';
    existing.isDefault = false;
    await existing.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'warehouse',
      entityId: String(existing._id),
      action: 'warehouse_archived',
      beforeState,
      afterState: { name: existing.name, code: existing.code, status: 'archived', isDefault: false },
      correlationId: req.correlationId,
    });

    return res.json({ warehouse: { ...existing.toObject(), id: String(existing._id) } });
  }),
);

export default router;
