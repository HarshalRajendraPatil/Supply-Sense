import express from 'express';
import {
  createWarehouseSchema,
  objectIdSchema,
  PERMISSIONS,
  updateWarehouseSchema,
} from '@supplysense/contracts';
import { normalizeSku } from '@supplysense/utils';
import { Warehouse } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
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
    if (req.body.isDefault) {
      await Warehouse.updateMany(
        { organizationId: req.tenant.organizationId },
        { $set: { isDefault: false } },
      );
    }

    const warehouse = await Warehouse.create({
      organizationId: req.tenant.organizationId,
      name: req.body.name,
      code,
      location: req.body.location,
      capacityUnits: req.body.capacityUnits,
      isDefault: req.body.isDefault,
    });

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'warehouse',
      entityId: String(warehouse._id),
      action: 'warehouse_created',
      afterState: { name: warehouse.name, code: warehouse.code },
      correlationId: req.correlationId,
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
    const warehouse = await Warehouse.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    });
    if (!warehouse) throw notFound('Warehouse not found');

    const beforeState = warehouse.toObject();
    if (req.body.isDefault === true) {
      await Warehouse.updateMany(
        { organizationId: req.tenant.organizationId, _id: { $ne: warehouse._id } },
        { $set: { isDefault: false } },
      );
    }
    Object.assign(warehouse, {
      ...(req.body.name !== undefined ? { name: req.body.name } : {}),
      ...(req.body.code !== undefined ? { code: normalizeSku(req.body.code) } : {}),
      ...(req.body.location !== undefined ? { location: req.body.location } : {}),
      ...(req.body.capacityUnits !== undefined ? { capacityUnits: req.body.capacityUnits } : {}),
      ...(req.body.isDefault !== undefined ? { isDefault: req.body.isDefault } : {}),
      ...(req.body.status !== undefined ? { status: req.body.status } : {}),
    });
    await warehouse.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'warehouse',
      entityId: String(warehouse._id),
      action: 'warehouse_updated',
      beforeState: { name: beforeState.name, status: beforeState.status },
      afterState: { name: warehouse.name, status: warehouse.status },
      correlationId: req.correlationId,
    });

    return res.json({ warehouse: { ...warehouse.toObject(), id: String(warehouse._id) } });
  }),
);

router.delete(
  '/:id',
  requirePermission(PERMISSIONS.WAREHOUSES_WRITE),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid warehouse ID');
    const warehouse = await Warehouse.findOneAndUpdate(
      { _id: req.params.id, organizationId: req.tenant.organizationId },
      { $set: { status: 'archived', isDefault: false } },
      { new: true },
    ).lean();
    if (!warehouse) throw notFound('Warehouse not found');

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'warehouse',
      entityId: String(warehouse._id),
      action: 'warehouse_archived',
      correlationId: req.correlationId,
    });

    return res.json({ warehouse: { ...warehouse, id: String(warehouse._id) } });
  }),
);

export default router;
