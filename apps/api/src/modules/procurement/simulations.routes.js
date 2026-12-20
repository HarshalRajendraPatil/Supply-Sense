import crypto from 'node:crypto';
import express from 'express';
import { createSimulationSchema, PERMISSIONS } from '@supplysense/contracts';
import { ProcessingJob, SimulationRun } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.SIMULATIONS_READ),
  asyncHandler(async (req, res) => {
    const items = await SimulationRun.find({ organizationId: req.tenant.organizationId })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return res.json({ items: items.map((s) => ({ ...s, id: String(s._id) })) });
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.SIMULATIONS_READ),
  asyncHandler(async (req, res) => {
    const run = await SimulationRun.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!run) throw notFound('Simulation run not found');
    return res.json({ simulation: { ...run, id: String(run._id) } });
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.SIMULATIONS_TRIGGER),
  validate(createSimulationSchema),
  asyncHandler(async (req, res) => {
    const run = await SimulationRun.create({
      organizationId: req.tenant.organizationId,
      policyName: req.body.policyName,
      startDate: new Date(req.body.startDate),
      endDate: new Date(req.body.endDate),
      randomSeed: req.body.randomSeed,
      parameters: req.body.parameters,
      isSimulated: true,
      status: 'queued',
    });

    const job = await ProcessingJob.create({
      organizationId: req.tenant.organizationId,
      jobType: 'simulation_backtest',
      stage: 'pending_worker_setup',
      entityType: 'simulation_run',
      entityId: run._id,
      bullmqQueue: 'simulation',
      status: 'queued',
      idempotencyKey: `sim-${run._id}-${crypto.randomUUID().slice(0, 8)}`,
      correlationId: req.correlationId,
      safeMessage:
        'Saved in MongoDB. BullMQ worker and Python policy simulation engine are scheduled for a later phase.',
      requestedByUserId: req.user.id,
    });

    return res.status(202).json({
      phasePending: 'bullmq_and_python_ai',
      message:
        'Simulation request recorded. Policy backtesting executes once BullMQ workers and the Python simulation service are connected.',
      simulation: { ...run.toObject(), id: String(run._id) },
      job: { ...job.toObject(), id: String(job._id) },
    });
  }),
);

export default router;
