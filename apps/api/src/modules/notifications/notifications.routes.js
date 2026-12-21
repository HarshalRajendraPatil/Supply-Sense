import express from 'express';
import {
  listNotificationsQuerySchema,
  objectIdSchema,
  PERMISSIONS,
} from '@supplysense/contracts';
import { Notification } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse } from '../../utils/pagination.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.NOTIFICATIONS_READ),
  validate(listNotificationsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, unreadOnly } = req.query;
    const userId = req.user.id;
    const baseFilter = {
      organizationId: req.tenant.organizationId,
      $or: [{ userId: null }, { userId }],
    };
    const isReadExpr = (n) =>
      n.userId ? Boolean(n.isRead) : Boolean(n.isRead) || (n.readByUserIds || []).some((id) => String(id) === String(userId));
    const unreadQuery = {
      ...baseFilter,
      $and: [
        {
          $or: [
            { userId, isRead: false },
            { userId: null, isRead: false, readByUserIds: { $ne: userId } },
          ],
        },
      ],
    };
    const filter = unreadOnly ? unreadQuery : baseFilter;

    const [items, total, unreadCount] = await Promise.all([
      Notification.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments(unreadQuery),
    ]);

    return res.json({
      ...buildPaginatedResponse({
        items: items.map((n) => ({ ...n, id: String(n._id), isRead: isReadExpr(n) })),
        total,
        page,
        limit,
      }),
      unreadCount,
    });
  }),
);

router.patch(
  '/:id/read',
  requirePermission(PERMISSIONS.NOTIFICATIONS_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid notification ID');
    const existing = await Notification.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
      $or: [{ userId: null }, { userId: req.user.id }],
    });
    if (!existing) throw notFound('Notification not found');

    if (existing.userId) {
      existing.isRead = true;
      existing.readAt = existing.readAt || new Date();
    } else {
      const uid = String(req.user.id);
      if (!(existing.readByUserIds || []).some((id) => String(id) === uid)) {
        existing.readByUserIds.push(req.user.id);
      }
    }
    await existing.save();

    return res.json({
      notification: { ...existing.toObject(), id: String(existing._id), isRead: true },
    });
  }),
);

router.post(
  '/read-all',
  requirePermission(PERMISSIONS.NOTIFICATIONS_READ),
  asyncHandler(async (req, res) => {
    await Promise.all([
      Notification.updateMany(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          isRead: false,
        },
        { $set: { isRead: true, readAt: new Date() } },
      ),
      Notification.updateMany(
        {
          organizationId: req.tenant.organizationId,
          userId: null,
          readByUserIds: { $ne: req.user.id },
        },
        { $addToSet: { readByUserIds: req.user.id } },
      ),
    ]);
    return res.json({ message: 'All notifications marked as read' });
  }),
);

export default router;
