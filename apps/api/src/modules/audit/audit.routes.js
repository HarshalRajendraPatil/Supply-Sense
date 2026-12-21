import express from 'express';
import { objectIdSchema, paginationQuerySchema, PERMISSIONS } from '@supplysense/contracts';
import { computeAuditChanges, escapeRegExp } from '@supplysense/utils';
import { AuditLog, OrganizationMember, User } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { badRequest } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse, resolveSort } from '../../utils/pagination.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.AUDIT_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search, sortBy, sortOrder } = req.query;
    const filter = { organizationId: req.tenant.organizationId };

    if (req.query.entityType) filter.entityType = String(req.query.entityType).trim();
    if (req.query.entityId) filter.entityId = String(req.query.entityId).trim();
    if (req.query.action) filter.action = String(req.query.action).trim();
    if (req.query.userId) {
      if (!objectIdSchema.safeParse(req.query.userId).success) {
        throw badRequest('Invalid userId filter', 'INVALID_ID');
      }
      filter.userId = req.query.userId;
    }

    if (req.query.dateFrom || req.query.dateTo) {
      const range = {};
      if (req.query.dateFrom) {
        const from = new Date(String(req.query.dateFrom));
        if (Number.isNaN(from.getTime())) {
          throw badRequest('Invalid dateFrom filter', 'INVALID_DATE');
        }
        range.$gte = from;
      }
      if (req.query.dateTo) {
        const to = new Date(String(req.query.dateTo));
        if (Number.isNaN(to.getTime())) {
          throw badRequest('Invalid dateTo filter', 'INVALID_DATE');
        }
        // Inclusive end-of-day when YYYY-MM-DD date string is passed
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.dateTo))) {
          to.setUTCHours(23, 59, 59, 999);
        }
        range.$lte = to;
      }
      if (Object.keys(range).length > 0) filter.createdAt = range;
    }

    if (search) {
      const rx = new RegExp(escapeRegExp(search), 'i');
      const matchedUsers = await User.find({
        $or: [{ name: rx }, { email: rx }],
      })
        .select('_id')
        .lean();
      const orgMemberIds = await OrganizationMember.find({
        organizationId: req.tenant.organizationId,
        userId: { $in: matchedUsers.map((u) => u._id) },
      })
        .select('userId')
        .lean();
      const matchingUserIds = orgMemberIds.map((m) => m.userId);

      filter.$or = [
        { action: rx },
        { entityType: rx },
        { entityId: rx },
        { correlationId: rx },
        { 'beforeState.sku': rx },
        { 'afterState.sku': rx },
        { 'beforeState.orderNumber': rx },
        { 'afterState.orderNumber': rx },
        { 'afterState.poNumber': rx },
        { 'beforeState.poNumber': rx },
        { 'beforeState.invoiceNumber': rx },
        { 'afterState.invoiceNumber': rx },
        { 'beforeState.name': rx },
        { 'afterState.name': rx },
        { 'beforeState.canonicalName': rx },
        { 'afterState.canonicalName': rx },
        { 'afterState.code': rx },
        { 'afterState.email': rx },
        { 'afterState.sourceSku': rx },
        { 'beforeState.sourceSku': rx },
        { 'beforeState.targetSku': rx },
        { 'afterState.notes': rx },
        ...(matchingUserIds.length > 0 ? [{ userId: { $in: matchingUserIds } }] : []),
      ];
    }

    const sort = resolveSort(
      sortBy,
      sortOrder,
      ['createdAt', 'action', 'entityType', 'entityId'],
      { createdAt: -1 },
    );

    const orgScope = { organizationId: req.tenant.organizationId };
    const [items, total, entityTypes, actions, members] = await Promise.all([
      AuditLog.find(filter)
        .populate('userId', 'name email')
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AuditLog.countDocuments(filter),
      AuditLog.distinct('entityType', orgScope),
      AuditLog.distinct('action', orgScope),
      OrganizationMember.find(orgScope).populate('userId', 'name email').lean(),
    ]);

    return res.json({
      ...buildPaginatedResponse({
        items: items.map((l) => ({
          ...l,
          id: String(l._id),
          user:
            l.userId && typeof l.userId === 'object'
              ? { id: String(l.userId._id), name: l.userId.name, email: l.userId.email }
              : null,
          changes: computeAuditChanges(l.beforeState, l.afterState),
        })),
        total,
        page,
        limit,
      }),
      availableFilters: {
        entityTypes: entityTypes.filter(Boolean).sort(),
        actions: actions.filter(Boolean).sort(),
        users: members
          .filter((m) => m.userId && typeof m.userId === 'object')
          .map((m) => ({
            id: String(m.userId._id),
            name: m.userId.name,
            email: m.userId.email,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      },
    });
  }),
);

export default router;
