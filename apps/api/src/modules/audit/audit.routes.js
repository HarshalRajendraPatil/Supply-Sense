import express from 'express';
import { paginationQuerySchema, PERMISSIONS } from '@supplysense/contracts';
import { AuditLog } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse } from '../../utils/pagination.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.AUDIT_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.entityType) filter.entityType = String(req.query.entityType);
    if (req.query.entityId) filter.entityId = String(req.query.entityId);

    const [items, total] = await Promise.all([
      AuditLog.find(filter)
        .populate('userId', 'name email')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AuditLog.countDocuments(filter),
    ]);

    return res.json(
      buildPaginatedResponse({
        items: items.map((l) => ({
          ...l,
          id: String(l._id),
          user: l.userId ? { name: l.userId.name, email: l.userId.email } : null,
        })),
        total,
        page,
        limit,
      }),
    );
  }),
);

export default router;
