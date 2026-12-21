import crypto from 'node:crypto';
import express from 'express';
import {
  generateRecommendationsSchema,
  modifyRecommendationSchema,
  objectIdSchema,
  paginationQuerySchema,
  PERMISSIONS,
  recommendationActionBodySchema,
  recommendationDecisionSchema,
} from '@supplysense/contracts';
import { OUTBOX_EVENT_TYPES, QUEUES } from '@supplysense/queue';
import { escapeRegExp } from '@supplysense/utils';
import { withTransaction } from '../../database/connection.js';
import {
  ProcurementRecommendation,
  Product,
  RecommendationApproval,
  Supplier,
  SupplierProduct,
  Warehouse,
} from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { createNotification } from '../../services/notification.service.js';
import { enqueueJobWithOutbox, isQueueConfigured } from '../../services/queue.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse, resolveSort } from '../../utils/pagination.js';
import {
  createDraftPoFromRecommendation,
  ensureSupplierExists,
  generateRuleBasedRecommendations,
} from './procurement.service.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.RECOMMENDATIONS_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search, sortBy, sortOrder } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.status) filter.status = String(req.query.status);

    if (search) {
      const rx = new RegExp(escapeRegExp(search), 'i');
      const [matchingProducts, matchingSuppliers, matchingWarehouses] = await Promise.all([
        Product.find({
          organizationId: req.tenant.organizationId,
          $or: [{ sku: rx }, { canonicalName: rx }],
        })
          .select('_id')
          .lean(),
        Supplier.find({
          organizationId: req.tenant.organizationId,
          $or: [{ name: rx }, { code: rx }],
        })
          .select('_id')
          .lean(),
        Warehouse.find({
          organizationId: req.tenant.organizationId,
          $or: [{ name: rx }, { code: rx }],
        })
          .select('_id')
          .lean(),
      ]);
      filter.$or = [
        { rationale: rx },
        { source: rx },
        { status: rx },
        ...(matchingProducts.length > 0
          ? [{ productId: { $in: matchingProducts.map((p) => p._id) } }]
          : []),
        ...(matchingSuppliers.length > 0
          ? [{ supplierId: { $in: matchingSuppliers.map((s) => s._id) } }]
          : []),
        ...(matchingWarehouses.length > 0
          ? [{ warehouseId: { $in: matchingWarehouses.map((w) => w._id) } }]
          : []),
      ];
    }

    const sort = resolveSort(
      sortBy,
      sortOrder,
      ['recommendedQuantity', 'estimatedCostMinor', 'status', 'source', 'createdAt'],
      { createdAt: -1 },
    );

    const [items, total] = await Promise.all([
      ProcurementRecommendation.find(filter)
        .populate('productId', 'sku canonicalName baseUnit')
        .populate('warehouseId', 'name code')
        .populate('supplierId', 'name code quotedLeadTimeDays')
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ProcurementRecommendation.countDocuments(filter),
    ]);

    return res.json(
      buildPaginatedResponse({
        items: items.map((r) => ({
          ...r,
          id: String(r._id),
          product: r.productId ? { ...r.productId, id: String(r.productId._id) } : null,
          warehouse: r.warehouseId ? { ...r.warehouseId, id: String(r.warehouseId._id) } : null,
          supplier: r.supplierId ? { ...r.supplierId, id: String(r.supplierId._id) } : null,
        })),
        total,
        page,
        limit,
      }),
    );
  }),
);

router.post(
  '/generate',
  requirePermission(PERMISSIONS.RECOMMENDATIONS_GENERATE),
  validate(generateRecommendationsSchema),
  asyncHandler(async (req, res) => {
    if (req.body.async) {
      const { job } = await enqueueJobWithOutbox({
        organizationId: req.tenant.organizationId,
        jobType: 'procurement_optimization',
        bullmqQueue: QUEUES.PROCUREMENT_OPTIMIZATION,
        eventType: OUTBOX_EVENT_TYPES.RECOMMENDATION_GENERATE_REQUESTED,
        aggregateType: 'procurement_recommendation_run',
        idempotencyKey: `rec-gen-${req.tenant.organizationId}-${crypto.randomUUID().slice(0, 8)}`,
        correlationId: req.correlationId,
        requestedByUserId: req.user.id,
        safeMessage: isQueueConfigured()
          ? 'Rule-based recommendation generation queued via outbox for BullMQ worker.'
          : 'Recommendation run saved in outbox. Connect Redis + BullMQ worker to process asynchronously.',
        payload: {
          warehouseId: req.body.warehouseId || null,
          lookbackDays: req.body.lookbackDays,
          horizonDays: req.body.horizonDays,
        },
      });
      return res.status(202).json({
        dispatchMode: isQueueConfigured() ? 'outbox_bullmq' : 'outbox_pending_redis',
        job: { ...job.toObject(), id: String(job._id) },
      });
    }

    const created = await generateRuleBasedRecommendations({
      organizationId: req.tenant.organizationId,
      warehouseId: req.body.warehouseId || null,
      lookbackDays: req.body.lookbackDays,
      horizonDays: req.body.horizonDays,
    });

    if (created.length > 0) {
      await createNotification({
        organizationId: req.tenant.organizationId,
        type: 'recommendation_pending',
        severity: 'info',
        title: `${created.length} New Purchase Recommendation(s)`,
        message: 'Rule-based reorder drafts are awaiting human review and approval.',
        link: '/procurement',
        dedupeKey: `pending_recs:${new Date().toISOString()}`,
      });
    }

    return res.status(201).json({
      generatedCount: created.length,
      source: 'rule_based_mern',
      note: 'Deterministic reorder-point logic used during MERN phase. Google OR-Tools optimization + ML demand quantiles plug in during the Python AI phase.',
      items: created.map((r) => ({ ...r, id: String(r._id) })),
    });
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.RECOMMENDATIONS_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid recommendation ID');
    const rec = await ProcurementRecommendation.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    })
      .populate('productId', 'sku canonicalName baseUnit category')
      .populate('warehouseId', 'name code location')
      .populate('supplierId', 'name code email quotedLeadTimeDays')
      .lean();
    if (!rec) throw notFound('Recommendation not found');

    const [approvals, alternativeOffers] = await Promise.all([
      RecommendationApproval.find({
        organizationId: req.tenant.organizationId,
        recommendationId: rec._id,
      })
        .populate('userId', 'name email')
        .sort({ createdAt: -1 })
        .lean(),
      SupplierProduct.find({
        organizationId: req.tenant.organizationId,
        productId: rec.productId?._id,
      })
        .populate('supplierId', 'name code quotedLeadTimeDays')
        .lean(),
    ]);

    return res.json({
      recommendation: {
        ...rec,
        id: String(rec._id),
        product: rec.productId ? { ...rec.productId, id: String(rec.productId._id) } : null,
        warehouse: rec.warehouseId ? { ...rec.warehouseId, id: String(rec.warehouseId._id) } : null,
        supplier: rec.supplierId ? { ...rec.supplierId, id: String(rec.supplierId._id) } : null,
      },
      approvals: approvals.map((a) => ({
        ...a,
        id: String(a._id),
        user: a.userId ? { name: a.userId.name, email: a.userId.email } : null,
      })),
      alternativeOffers: alternativeOffers.map((o) => ({
        ...o,
        id: String(o._id),
        supplier: o.supplierId ? { ...o.supplierId, id: String(o.supplierId._id) } : null,
      })),
    });
  }),
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.RECOMMENDATIONS_APPROVE),
  validate(modifyRecommendationSchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid recommendation ID');

    const updated = await withTransaction(async (session) => {
      const rec = await ProcurementRecommendation.findOne({
        _id: req.params.id,
        organizationId: req.tenant.organizationId,
      }).session(session);
      if (!rec) throw notFound('Recommendation not found');
      if (rec.status === 'approved' || rec.status === 'rejected') {
        throw badRequest('Cannot modify a finalized recommendation', 'FINALIZED_RECOMMENDATION');
      }

      const previousValues = {
        recommendedQuantity: rec.recommendedQuantity,
        supplierId: String(rec.supplierId),
        estimatedCostMinor: rec.estimatedCostMinor,
      };

      if (req.body.supplierId) {
        await ensureSupplierExists(req.tenant.organizationId, req.body.supplierId, session);
        rec.supplierId = req.body.supplierId;
      }
      if (req.body.recommendedQuantity) {
        rec.recommendedQuantity = req.body.recommendedQuantity;
      }
      if (req.body.recommendedOrderDate) {
        rec.recommendedOrderDate = new Date(req.body.recommendedOrderDate);
      }

      const offer = await SupplierProduct.findOne({
        organizationId: req.tenant.organizationId,
        supplierId: rec.supplierId,
        productId: rec.productId,
      })
        .session(session)
        .lean();
      if (offer) {
        rec.estimatedCostMinor = Math.round(
          rec.recommendedQuantity * offer.normalizedUnitPriceMinor,
        );
        rec.currency = offer.currency || rec.currency;
      } else if (req.body.supplierId) {
        rec.estimatedCostMinor = 0;
      }

      rec.status = 'modified';
      await rec.save({ session });

      await RecommendationApproval.create(
        [
          {
            organizationId: req.tenant.organizationId,
            recommendationId: rec._id,
            userId: req.user.id,
            decision: 'modified',
            previousValues,
            newValues: {
              recommendedQuantity: rec.recommendedQuantity,
              supplierId: String(rec.supplierId),
              estimatedCostMinor: rec.estimatedCostMinor,
            },
            comments: req.body.comments || 'Modified draft parameters',
          },
        ],
        { session },
      );

      await recordAuditLog(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          entityType: 'recommendation',
          entityId: String(rec._id),
          action: 'recommendation_modified',
          beforeState: previousValues,
          afterState: {
            recommendedQuantity: rec.recommendedQuantity,
            supplierId: String(rec.supplierId),
          },
          correlationId: req.correlationId,
        },
        session,
      );

      return rec;
    });

    return res.json({ recommendation: { ...updated.toObject(), id: String(updated._id) } });
  }),
);

async function handleDecision(req, res, forcedDecision) {
  if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid recommendation ID');
  const comments = String(req.body?.comments || '');
  const createDraftPurchaseOrder = Boolean(req.body?.createDraftPurchaseOrder);

  const result = await withTransaction(async (session) => {
    const rec = await ProcurementRecommendation.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    }).session(session);
    if (!rec) throw notFound('Recommendation not found');
    if (rec.status === 'approved' || rec.status === 'rejected') {
      throw badRequest(`Recommendation is already ${rec.status}`, 'ALREADY_FINALIZED');
    }

    const beforeStatus = rec.status;
    rec.status = forcedDecision;

    let draftPo = null;
    if (forcedDecision === 'approved' && createDraftPurchaseOrder) {
      const supplier = await Supplier.findOne({
        _id: rec.supplierId,
        organizationId: req.tenant.organizationId,
      })
        .session(session)
        .lean();
      if (!supplier) {
        throw badRequest('Supplier for this recommendation no longer exists', 'SUPPLIER_NOT_FOUND');
      }
      if (supplier.status === 'archived') {
        throw badRequest('Cannot create a draft PO for an archived supplier', 'SUPPLIER_ARCHIVED');
      }
      draftPo = await createDraftPoFromRecommendation(
        {
          organizationId: req.tenant.organizationId,
          recommendation: rec,
          supplier,
          userId: req.user.id,
        },
        session,
      );
      rec.createdPurchaseOrderId = draftPo._id;
    }

    await rec.save({ session });

    const [approval] = await RecommendationApproval.create(
      [
        {
          organizationId: req.tenant.organizationId,
          recommendationId: rec._id,
          userId: req.user.id,
          decision: forcedDecision,
          previousValues: { status: beforeStatus },
          newValues: { status: forcedDecision, createdPurchaseOrderId: draftPo?._id ?? null },
          comments,
        },
      ],
      { session },
    );

    await recordAuditLog(
      {
        organizationId: req.tenant.organizationId,
        userId: req.user.id,
        entityType: 'recommendation',
        entityId: String(rec._id),
        action: `recommendation_${forcedDecision}`,
        beforeState: { status: beforeStatus },
        afterState: { status: forcedDecision, draftPoId: draftPo ? String(draftPo._id) : null },
        correlationId: req.correlationId,
      },
      session,
    );

    return { rec, approval, draftPo };
  });

  return res.json({
    recommendation: { ...result.rec.toObject(), id: String(result.rec._id) },
    approval: { ...result.approval.toObject(), id: String(result.approval._id) },
    ...(result.draftPo
      ? { draftPurchaseOrder: { ...result.draftPo.toObject(), id: String(result.draftPo._id) } }
      : {}),
  });
}

router.post(
  '/:id/approve',
  requirePermission(PERMISSIONS.RECOMMENDATIONS_APPROVE),
  validate(recommendationActionBodySchema),
  asyncHandler((req, res) => handleDecision(req, res, 'approved')),
);

router.post(
  '/:id/reject',
  requirePermission(PERMISSIONS.RECOMMENDATIONS_APPROVE),
  validate(recommendationActionBodySchema),
  asyncHandler((req, res) => handleDecision(req, res, 'rejected')),
);

router.post(
  '/:id/defer',
  requirePermission(PERMISSIONS.RECOMMENDATIONS_APPROVE),
  validate(recommendationActionBodySchema),
  asyncHandler((req, res) => handleDecision(req, res, 'deferred')),
);

router.post(
  '/:id/decision',
  requirePermission(PERMISSIONS.RECOMMENDATIONS_APPROVE),
  validate(recommendationDecisionSchema),
  asyncHandler((req, res) => {
    if (req.body.decision === 'modified') {
      throw badRequest(
        'Use PATCH /api/v1/recommendations/:id to modify quantity, supplier, or order date',
        'USE_PATCH_FOR_MODIFY',
      );
    }
    return handleDecision(req, res, req.body.decision);
  }),
);

export default router;
