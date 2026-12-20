import express from 'express';
import { PERMISSIONS } from '@supplysense/contracts';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { getCachedDashboardSummary } from '../../services/cache.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildDashboardSummary } from './dashboard.service.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/summary',
  requirePermission(PERMISSIONS.ORG_READ),
  asyncHandler(async (req, res) => {
    const bypass = req.query.refresh === 'true';
    const { summary, cacheStatus } = await getCachedDashboardSummary(
      req.tenant.organizationId,
      () => buildDashboardSummary(req.tenant.organizationId),
      { bypass },
    );
    res.setHeader('X-Cache', cacheStatus);
    return res.json(summary);
  }),
);

export default router;
