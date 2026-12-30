import express from 'express';
import {
  backfillProductEmbeddingsSchema,
  confirmProductMatchSchema,
  createProductSchema,
  matchProductQuerySchema,
  mergeProductsSchema,
  objectIdSchema,
  paginationQuerySchema,
  PERMISSIONS,
  retrainProductMatcherSchema,
  updateProductSchema,
  upsertSupplierProductSchema,
} from '@supplysense/contracts';
import { OUTBOX_EVENT_TYPES, QUEUES } from '@supplysense/queue';
import { escapeRegExp, normalizeSku, normalizeUnitPriceMinor } from '@supplysense/utils';
import { env } from '../../config/env.js';
import { withTransaction } from '../../database/connection.js';
import {
  InventoryBalance,
  OutboxEvent,
  ProcessingJob,
  Product,
  ProductMatchCandidate,
  ProductMatchFeedback,
  ProductMatchModelState,
  SupplierProduct,
} from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { buildAiClientFromEnv } from '../../services/aiClient.service.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { emitJobEvent } from '../../services/jobStream.service.js';
import {
  backfillOrgEmbeddings,
  getOrgEmbeddingStats,
  syncProductEmbedding,
} from '../../services/productMatching.service.js';
import {
  getOrgTrainingStats,
  retrainOrgRerankerModel,
} from '../../services/productMatchingFeedback.service.js';
import { isQueueConfigured } from '../../services/queue.service.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse, resolveSort } from '../../utils/pagination.js';
import {
  decideMatchCandidate,
  ensureSupplierBelongsToOrg,
  findAndStoreMatchCandidates,
  mergeCanonicalProducts,
} from './products.service.js';

const router = express.Router();
router.use(authenticate);

const EMBEDDING_IDENTITY_FIELDS = [
  'sku',
  'canonicalName',
  'category',
  'brand',
  'modelNumber',
  'description',
  'specifications',
  'baseUnit',
];

router.get(
  '/',
  requirePermission(PERMISSIONS.PRODUCTS_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search, sortBy, sortOrder } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.status && ['active', 'archived'].includes(req.query.status)) {
      filter.status = req.query.status;
    } else if (req.query.includeArchived !== 'true') {
      filter.status = 'active';
    }
    if (req.query.category) {
      filter.category = String(req.query.category).trim();
    }
    if (search) {
      const rx = new RegExp(escapeRegExp(search), 'i');
      filter.$or = [{ sku: rx }, { canonicalName: rx }, { brand: rx }, { modelNumber: rx }];
    }

    const sort = resolveSort(
      sortBy,
      sortOrder,
      ['sku', 'canonicalName', 'category', 'brand', 'baseUnit', 'status', 'createdAt', 'standardCostMinor'],
      { createdAt: -1 },
    );

    const [items, total] = await Promise.all([
      Product.find(filter)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Product.countDocuments(filter),
    ]);

    return res.json(
      buildPaginatedResponse({
        items: items.map((p) => ({ ...p, id: String(p._id) })),
        total,
        page,
        limit,
      }),
    );
  }),
);

router.get(
  '/match/candidates',
  requirePermission(PERMISSIONS.PRODUCTS_READ),
  asyncHandler(async (req, res) => {
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.decisionStatus) filter.decisionStatus = String(req.query.decisionStatus);
    const [items, embeddingStats, trainingStats] = await Promise.all([
      ProductMatchCandidate.find(filter)
        .populate('candidateProductId', 'sku canonicalName brand modelNumber baseUnit')
        .populate('correctedProductId', 'sku canonicalName')
        .sort({ createdAt: -1, compositeScore: -1 })
        .limit(80)
        .lean(),
      getOrgEmbeddingStats({ Product, organizationId: req.tenant.organizationId }),
      getOrgTrainingStats({
        ProductMatchFeedback,
        ProductMatchModelState,
        organizationId: req.tenant.organizationId,
      }),
    ]);
    return res.json({
      aiMatchingConfigured: env.aiMatchingConfigured,
      embeddingStats,
      trainingStats,
      items: items.map((c) => ({
        ...c,
        id: String(c._id),
        candidateProduct: c.candidateProductId
          ? { ...c.candidateProductId, id: String(c.candidateProductId._id) }
          : null,
        correctedProduct: c.correctedProductId
          ? { ...c.correctedProductId, id: String(c.correctedProductId._id) }
          : null,
      })),
    });
  }),
);

router.post(
  '/embeddings/backfill',
  requirePermission(PERMISSIONS.PRODUCTS_MATCH),
  validate(backfillProductEmbeddingsSchema),
  asyncHandler(async (req, res) => {
    const { force, sync } = req.body;
    const organizationId = req.tenant.organizationId;

    if (sync || !isQueueConfigured()) {
      const aiClient = buildAiClientFromEnv(env);
      const stats = await backfillOrgEmbeddings({
        Product,
        aiClient,
        organizationId,
        force,
        correlationId: req.correlationId,
      });
      const embeddingStats = await getOrgEmbeddingStats({ Product, organizationId });
      await recordAuditLog({
        organizationId,
        userId: req.user.id,
        entityType: 'product_embeddings',
        entityId: String(organizationId),
        action: 'product_embeddings_synced',
        afterState: { ...stats, force },
        correlationId: req.correlationId,
      });
      return res.json({ mode: 'sync', stats, embeddingStats });
    }

    const idempotencyKey = `prod-embed-${organizationId}-${force ? 'force-' : ''}${Date.now()}`;
    const tx = await withTransaction(async (session) => {
      const [job] = await ProcessingJob.create(
        [
          {
            organizationId,
            jobType: 'product_matching',
            stage: 'outbox_pending',
            entityType: 'organization',
            entityId: organizationId,
            bullmqQueue: QUEUES.PRODUCT_MATCHING,
            status: 'queued',
            idempotencyKey,
            correlationId: req.correlationId,
            progress: 0,
            safeMessage: force
              ? 'Queued full SKU embedding rebuild (all-MiniLM-L6-v2).'
              : 'Queued missing SKU embedding sync (all-MiniLM-L6-v2).',
            requestedByUserId: req.user.id,
          },
        ],
        { session },
      );

      await OutboxEvent.create(
        [
          {
            organizationId,
            eventType: OUTBOX_EVENT_TYPES.PRODUCT_MATCH_REQUESTED,
            aggregateType: 'organization',
            aggregateId: organizationId,
            status: 'pending',
            maxAttempts: env.OUTBOX_MAX_ATTEMPTS,
            payload: {
              processingJobId: String(job._id),
              targetQueue: QUEUES.PRODUCT_MATCHING,
              mode: 'embedding_backfill',
              force,
              idempotencyKey,
              correlationId: req.correlationId,
              requestedByUserId: String(req.user.id),
            },
          },
        ],
        { session },
      );

      return { job: { ...job.toObject(), id: String(job._id) } };
    });

    emitJobEvent(organizationId, tx.job).catch(() => {});
    return res.status(202).json({ mode: 'queued', job: tx.job });
  }),
);

router.post(
  '/match',
  requirePermission(PERMISSIONS.PRODUCTS_MATCH),
  validate(matchProductQuerySchema),
  asyncHandler(async (req, res) => {
    const aiClient = buildAiClientFromEnv(env);
    const result = await findAndStoreMatchCandidates({
      organizationId: req.tenant.organizationId,
      ...req.body,
      aiClient,
      correlationId: req.correlationId,
    });
    return res.json(result);
  }),
);

router.post(
  '/match/retrain',
  requirePermission(PERMISSIONS.PRODUCTS_MATCH),
  validate(retrainProductMatcherSchema),
  asyncHandler(async (req, res) => {
    const aiClient = buildAiClientFromEnv(env);
    const retraining = await retrainOrgRerankerModel({
      ProductMatchFeedback,
      ProductMatchModelState,
      aiClient,
      organizationId: req.tenant.organizationId,
      trainedByUserId: req.user.id,
      includeSyntheticPrior: req.body.includeSyntheticPrior,
      correlationId: req.correlationId,
    });
    const trainingStats = await getOrgTrainingStats({
      ProductMatchFeedback,
      ProductMatchModelState,
      organizationId: req.tenant.organizationId,
    });
    if (retraining.trained) {
      await recordAuditLog({
        organizationId: req.tenant.organizationId,
        userId: req.user.id,
        entityType: 'product_match_model',
        entityId: String(req.tenant.organizationId),
        action: 'match_model_retrained',
        afterState: retraining.model,
        correlationId: req.correlationId,
      });
    }
    return res.json({ retraining, trainingStats });
  }),
);

router.post(
  '/match/:id/confirm',
  requirePermission(PERMISSIONS.PRODUCTS_MATCH),
  validate(confirmProductMatchSchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid match ID');
    const aiClient = buildAiClientFromEnv(env);
    const result = await decideMatchCandidate({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      matchId: req.params.id,
      decision: req.body.decision,
      candidateProductId: req.body.candidateProductId || null,
      reviewReason: req.body.reviewReason || '',
      aiClient,
      correlationId: req.correlationId,
    });
    return res.json(result);
  }),
);

router.post(
  '/merge',
  requirePermission(PERMISSIONS.PRODUCTS_ARCHIVE),
  validate(mergeProductsSchema),
  asyncHandler(async (req, res) => {
    const result = await mergeCanonicalProducts({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      ...req.body,
      correlationId: req.correlationId,
    });
    return res.json({ merged: result });
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.PRODUCTS_WRITE),
  validate(createProductSchema),
  asyncHandler(async (req, res) => {
    const product = await Product.create({
      ...req.body,
      organizationId: req.tenant.organizationId,
      sku: normalizeSku(req.body.sku),
    });

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'product',
      entityId: String(product._id),
      action: 'product_created',
      afterState: {
        sku: product.sku,
        canonicalName: product.canonicalName,
        category: product.category,
        brand: product.brand,
        modelNumber: product.modelNumber,
        description: product.description,
        specifications: product.specifications || {},
        baseUnit: product.baseUnit,
        standardCostMinor: product.standardCostMinor,
        currency: product.currency,
        defaultReorderPoint: product.defaultReorderPoint,
        defaultSafetyStock: product.defaultSafetyStock,
        defaultMaxStock: product.defaultMaxStock,
        status: product.status,
      },
      correlationId: req.correlationId,
    });

    // Opportunistically compute & cache embedding without blocking product creation
    if (env.aiMatchingConfigured) {
      const aiClient = buildAiClientFromEnv(env);
      syncProductEmbedding({
        Product,
        aiClient,
        product,
        correlationId: req.correlationId,
      }).catch(() => {});
    }

    return res.status(201).json({ product: { ...product.toObject(), id: String(product._id) } });
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.PRODUCTS_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid product ID');
    const product = await Product.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!product) throw notFound('Product not found');

    const [supplierOffers, balances] = await Promise.all([
      SupplierProduct.find({ organizationId: req.tenant.organizationId, productId: product._id })
        .populate('supplierId', 'name code status quotedLeadTimeDays defaultCurrency')
        .sort({ isPreferred: -1, normalizedUnitPriceMinor: 1 })
        .lean(),
      InventoryBalance.find({ organizationId: req.tenant.organizationId, productId: product._id })
        .populate('warehouseId', 'name code')
        .lean(),
    ]);

    return res.json({
      product: { ...product, id: String(product._id) },
      supplierOffers: supplierOffers.map((o) => ({
        ...o,
        id: String(o._id),
        supplier: o.supplierId ? { ...o.supplierId, id: String(o.supplierId._id) } : null,
      })),
      inventoryBalances: balances.map((b) => ({
        ...b,
        id: String(b._id),
        warehouse: b.warehouseId ? { ...b.warehouseId, id: String(b.warehouseId._id) } : null,
      })),
    });
  }),
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.PRODUCTS_WRITE),
  validate(updateProductSchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid product ID');
    const product = await Product.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    });
    if (!product) throw notFound('Product not found');

    const pickAuditFields = (p) => ({
      sku: p.sku,
      canonicalName: p.canonicalName,
      category: p.category,
      brand: p.brand,
      modelNumber: p.modelNumber,
      description: p.description,
      specifications: p.specifications ? JSON.parse(JSON.stringify(p.specifications)) : {},
      baseUnit: p.baseUnit,
      standardCostMinor: p.standardCostMinor,
      currency: p.currency,
      defaultReorderPoint: p.defaultReorderPoint,
      defaultSafetyStock: p.defaultSafetyStock,
      defaultMaxStock: p.defaultMaxStock,
      status: p.status,
    });
    const beforeState = pickAuditFields(product);
    const updates = { ...req.body };
    if (updates.sku) updates.sku = normalizeSku(updates.sku);
    Object.assign(product, updates);
    if (updates.specifications !== undefined) {
      product.markModified('specifications');
    }
    await product.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'product',
      entityId: String(product._id),
      action: 'product_updated',
      beforeState,
      afterState: pickAuditFields(product),
      correlationId: req.correlationId,
    });

    if (env.aiMatchingConfigured && EMBEDDING_IDENTITY_FIELDS.some((k) => updates[k] !== undefined)) {
      const aiClient = buildAiClientFromEnv(env);
      syncProductEmbedding({
        Product,
        aiClient,
        product,
        correlationId: req.correlationId,
      }).catch(() => {});
    }

    return res.json({ product: { ...product.toObject(), id: String(product._id) } });
  }),
);

router.delete(
  '/:id',
  requirePermission(PERMISSIONS.PRODUCTS_ARCHIVE),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid product ID');
    const product = await Product.findOneAndUpdate(
      { _id: req.params.id, organizationId: req.tenant.organizationId },
      { $set: { status: 'archived' } },
      { new: true },
    ).lean();
    if (!product) throw notFound('Product not found');

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'product',
      entityId: String(product._id),
      action: 'product_archived',
      afterState: { sku: product.sku },
      correlationId: req.correlationId,
    });

    return res.json({ product: { ...product, id: String(product._id) } });
  }),
);

router.post(
  '/:id/supplier-products',
  requirePermission(PERMISSIONS.SUPPLIERS_WRITE),
  validate(upsertSupplierProductSchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid product ID');
    const product = await Product.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!product) throw notFound('Product not found');
    if (product.status === 'archived') {
      throw badRequest('Cannot link supplier offers to an archived product', 'PRODUCT_ARCHIVED');
    }
    const supplier = await ensureSupplierBelongsToOrg(req.tenant.organizationId, req.body.supplierId);
    if (supplier.status === 'archived') {
      throw badRequest('Cannot link supplier offers for an archived supplier', 'SUPPLIER_ARCHIVED');
    }

    const normalizedUnitPriceMinor = normalizeUnitPriceMinor(
      req.body.lastKnownPriceMinor,
      req.body.packQuantity,
    );

    const { existingOffer, offer } = await withTransaction(async (session) => {
      if (req.body.isPreferred) {
        await SupplierProduct.updateMany(
          { organizationId: req.tenant.organizationId, productId: product._id },
          { $set: { isPreferred: false } },
          { session },
        );
      }

      const prev = await SupplierProduct.findOne({
        organizationId: req.tenant.organizationId,
        supplierId: req.body.supplierId,
        productId: product._id,
      })
        .session(session)
        .lean();

      const saved = await SupplierProduct.findOneAndUpdate(
        {
          organizationId: req.tenant.organizationId,
          supplierId: req.body.supplierId,
          productId: product._id,
        },
        {
          $set: {
            ...req.body,
            productId: product._id,
            normalizedUnitPriceMinor,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true, session },
      ).lean();

      return { existingOffer: prev, offer: saved };
    });

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'supplier_product',
      entityId: String(offer._id),
      action: existingOffer ? 'supplier_offer_updated' : 'supplier_offer_created',
      beforeState: existingOffer
        ? {
            sku: product.sku,
            supplierId: String(existingOffer.supplierId),
            supplierProductName: existingOffer.supplierProductName,
            lastKnownPriceMinor: existingOffer.lastKnownPriceMinor,
            normalizedUnitPriceMinor: existingOffer.normalizedUnitPriceMinor,
            packQuantity: existingOffer.packQuantity,
            moq: existingOffer.moq,
            leadTimeDays: existingOffer.leadTimeDays,
            isPreferred: existingOffer.isPreferred,
          }
        : null,
      afterState: {
        sku: product.sku,
        supplierId: String(offer.supplierId),
        supplierProductName: offer.supplierProductName,
        lastKnownPriceMinor: offer.lastKnownPriceMinor,
        normalizedUnitPriceMinor: offer.normalizedUnitPriceMinor,
        packQuantity: offer.packQuantity,
        moq: offer.moq,
        leadTimeDays: offer.leadTimeDays,
        isPreferred: offer.isPreferred,
      },
      correlationId: req.correlationId,
    });

    return res.json({ supplierProduct: { ...offer, id: String(offer._id) } });
  }),
);

router.delete(
  '/:id/supplier-products/:offerId',
  requirePermission(PERMISSIONS.SUPPLIERS_WRITE),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid product ID');
    if (!objectIdSchema.safeParse(req.params.offerId).success) throw badRequest('Invalid offer ID');
    const deleted = await SupplierProduct.findOneAndDelete({
      _id: req.params.offerId,
      productId: req.params.id,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!deleted) throw notFound('Supplier offer not found');

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'supplier_product',
      entityId: String(deleted._id),
      action: 'supplier_offer_removed',
      beforeState: { productId: req.params.id, supplierId: String(deleted.supplierId) },
      correlationId: req.correlationId,
    });

    return res.json({ deleted: true, id: String(deleted._id) });
  }),
);

export default router;
