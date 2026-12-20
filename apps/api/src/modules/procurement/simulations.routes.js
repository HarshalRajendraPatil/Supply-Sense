import crypto from 'node:crypto';
import express from 'express';
import { createSimulationSchema, objectIdSchema, PERMISSIONS } from '@supplysense/contracts';
import { OUTBOX_EVENT_TYPES, QUEUES } from '@supplysense/queue';
import { withTransaction } from '../../database/connection.js';
import { SimulationRun } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { emitJobEvent } from '../../services/jobStream.service.js';
import { enqueueJobWithOutbox, isQueueConfigured } from '../../services/queue.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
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
    if (!objectIdSchema.safeParse(req.params.id).success) {
      throw badRequest('Invalid simulation ID');
    }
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
    const startDate = new Date(req.body.startDate);
    const endDate = new Date(req.body.endDate);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      throw badRequest('Valid startDate and endDate are required', 'INVALID_DATE_RANGE');
    }
    if (endDate < startDate) {
      throw badRequest('endDate must be on or after startDate', 'INVALID_DATE_RANGE');
    }

    const { run, job } = await withTransaction(async (session) => {
      const [createdRun] = await SimulationRun.create(
        [
          {
            organizationId: req.tenant.organizationId,
            policyName: req.body.policyName,
            startDate,
            endDate,
            randomSeed: req.body.randomSeed,
            parameters: req.body.parameters,
            isSimulated: true,
            status: 'queued',
          },
        ],
        { session },
      );

      const { job: createdJob } = await enqueueJobWithOutbox({
        organizationId: req.tenant.organizationId,
        jobType: 'simulation_backtest',
        bullmqQueue: QUEUES.SIMULATION,
        eventType: OUTBOX_EVENT_TYPES.SIMULATION_RUN_REQUESTED,
        aggregateType: 'simulation_run',
        aggregateId: createdRun._id,
        entityType: 'simulation_run',
        entityId: createdRun._id,
        idempotencyKey: `sim-${createdRun._id}-${crypto.randomUUID().slice(0, 8)}`,
        correlationId: req.correlationId,
        requestedByUserId: req.user.id,
        safeMessage: isQueueConfigured()
          ? 'Queued via transactional outbox for BullMQ worker. Policy backtest engine unlocks in Phase C Python AI.'
          : 'Saved in MongoDB outbox. BullMQ worker and Python policy simulation engine are scheduled for later execution.',
        payload: { simulationRunId: String(createdRun._id) },
        session,
      });

      return { run: createdRun, job: createdJob };
    });

    emitJobEvent(req.tenant.organizationId, job).catch(() => {});

    return res.status(202).json({
      phasePending: isQueueConfigured() ? 'python_ai' : 'bullmq_and_python_ai',
      dispatchMode: isQueueConfigured() ? 'outbox_bullmq' : 'outbox_pending_redis',
      message: isQueueConfigured()
        ? 'Simulation request queued via outbox for BullMQ worker.'
        : 'Simulation request recorded in outbox. Policy backtesting executes once Redis/BullMQ workers and Python simulation services are connected.',
      simulation: { ...run.toObject(), id: String(run._id) },
      job: { ...job.toObject(), id: String(job._id) },
    });
  }),
);

export default router;
