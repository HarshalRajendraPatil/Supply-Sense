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
    const baseFilter = {
      organizationId: req.tenant.organizationId,
      $or: [{ userId: null }, { userId: req.user.id }],
    };
    const filter = unreadOnly ? { ...baseFilter, isRead: false } : baseFilter;

    const [items, total, unreadCount] = await Promise.all([
      Notification.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments({ ...baseFilter, isRead: false }),
    ]);

    return res.json({
      ...buildPaginatedResponse({
        items: items.map((n) => ({ ...n, id: String(n._id) })),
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
    const updated = await Notification.findOneAndUpdate(
      {
        _id: req.params.id,
        organizationId: req.tenant.organizationId,
        $or: [{ userId: null }, { userId: req.user.id }],
      },
      { $set: { isRead: true, readAt: new Date() } },
      { new: true },
    ).lean();
    if (!updated) throw notFound('Notification not found');
    return res.json({ notification: { ...updated, id: String(updated._id) } });
  }),
);

router.post(
  '/read-all',
  requirePermission(PERMISSIONS.NOTIFICATIONS_READ),
  asyncHandler(async (req, res) => {
    await Notification.updateMany(
      {
        organizationId: req.tenant.organizationId,
        $or: [{ userId: null }, { userId: req.user.id }],
        isRead: false,
      },
      { $set: { isRead: true, readAt: new Date() } },
    );
    return res.json({ message: 'All notifications marked as read' });
  }),
);

export default router;
