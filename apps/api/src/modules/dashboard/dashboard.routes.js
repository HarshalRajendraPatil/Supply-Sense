import express from 'express';
import { PERMISSIONS } from '@supplysense/contracts';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildDashboardSummary } from './dashboard.service.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/summary',
  requirePermission(PERMISSIONS.ORG_READ),
  asyncHandler(async (req, res) => {
    const summary = await buildDashboardSummary(req.tenant.organizationId);
    return res.json(summary);
  }),
);

export default router;
