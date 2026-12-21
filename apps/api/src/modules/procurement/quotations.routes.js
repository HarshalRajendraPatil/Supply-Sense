import express from 'express';
import { z } from 'zod';
import {
  CURRENCIES,
  objectIdSchema,
  paginationQuerySchema,
  PERMISSIONS,
  PRODUCT_UNITS,
  QUOTATION_STATUSES,
} from '@supplysense/contracts';
import { escapeRegExp, normalizeDocumentIdentifier } from '@supplysense/utils';
import { withTransaction } from '../../database/connection.js';
import {
  Product,
  PurchaseOrder,
  Quotation,
  Supplier,
  Warehouse,
} from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { badRequest, conflict, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse, resolveSort } from '../../utils/pagination.js';
import { assertAllExistInOrg } from '../../utils/tenantGuards.js';
import { computeLineItemsTotals } from './procurement.service.js';

const router = express.Router();
router.use(authenticate);

const lineSchema = z.object({
  productId: objectIdSchema.nullable().optional(),
  description: z.string().trim().min(1).max(300),
  quantity: z.number().positive(),
  unit: z.enum(PRODUCT_UNITS).default('unit'),
  unitPriceMinor: z.number().int().min(0),
  discountPercent: z.number().min(0).max(100).default(0),
  taxPercent: z.number().min(0).max(100).default(0),
});

const createQuotationSchema = z.object({
  supplierId: objectIdSchema,
  quotationNumber: z.string().trim().min(1).max(80),
  quotationDate: z.string().optional(),
  validUntil: z.string().nullable().optional(),
  leadTimeDays: z.number().int().min(0).max(365).nullable().optional(),
  paymentTerms: z.string().trim().max(80).default('Net 30'),
  currency: z.enum(CURRENCIES).default('INR'),
  lineItems: z.array(lineSchema).min(1).max(200),
  notes: z.string().trim().max(1000).default(''),
});

const convertToPoSchema = z.object({
  warehouseId: objectIdSchema,
  orderNumber: z.string().trim().min(1).max(80),
  promisedDeliveryDate: z.string().min(8),
  notes: z.string().trim().max(1000).default(''),
});

const updateStatusSchema = z.object({
  status: z.enum(QUOTATION_STATUSES),
});

router.get(
  '/',
  requirePermission(PERMISSIONS.PROCUREMENT_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search, sortBy, sortOrder } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.status && QUOTATION_STATUSES.includes(String(req.query.status))) {
      filter.status = String(req.query.status);
    }
    if (req.query.supplierId) {
      if (!objectIdSchema.safeParse(req.query.supplierId).success) {
        throw badRequest('Invalid supplierId filter', 'INVALID_ID');
      }
      filter.supplierId = req.query.supplierId;
    }
    if (search) {
      const rx = new RegExp(escapeRegExp(search), 'i');
      const matchingSuppliers = await Supplier.find({
        organizationId: req.tenant.organizationId,
        $or: [{ name: rx }, { code: rx }],
      })
        .select('_id')
        .lean();
      filter.$or = [
        { quotationNumber: rx },
        { notes: rx },
        { status: rx },
        ...(matchingSuppliers.length > 0
          ? [{ supplierId: { $in: matchingSuppliers.map((s) => s._id) } }]
          : []),
      ];
    }

    const sort = resolveSort(
      sortBy,
      sortOrder,
      ['quotationNumber', 'quotationDate', 'validUntil', 'totalAmountMinor', 'status', 'createdAt'],
      { quotationDate: -1, createdAt: -1 },
    );

    const [items, total] = await Promise.all([
      Quotation.find(filter)
        .populate('supplierId', 'name code')
        .populate('convertedPoId', 'orderNumber status')
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Quotation.countDocuments(filter),
    ]);

    return res.json(
      buildPaginatedResponse({
        items: items.map((q) => ({
          ...q,
          id: String(q._id),
          supplier: q.supplierId ? { ...q.supplierId, id: String(q.supplierId._id) } : null,
          convertedPo: q.convertedPoId
            ? { ...q.convertedPoId, id: String(q.convertedPoId._id) }
            : null,
        })),
        total,
        page,
        limit,
      }),
    );
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.PROCUREMENT_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid quotation ID');
    const q = await Quotation.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    })
      .populate('supplierId', 'name code email phone paymentTerms')
      .populate('documentId', 'originalFileName documentType processingStatus')
      .populate('convertedPoId', 'orderNumber status')
      .populate('approvedByUserId', 'name email')
      .populate('lineItems.productId', 'sku canonicalName baseUnit')
      .lean();
    if (!q) throw notFound('Quotation not found');

    return res.json({
      quotation: {
        ...q,
        id: String(q._id),
        supplier: q.supplierId ? { ...q.supplierId, id: String(q.supplierId._id) } : null,
        document: q.documentId ? { ...q.documentId, id: String(q.documentId._id) } : null,
        convertedPo: q.convertedPoId ? { ...q.convertedPoId, id: String(q.convertedPoId._id) } : null,
        approvedBy: q.approvedByUserId ? { ...q.approvedByUserId, id: String(q.approvedByUserId._id) } : null,
      },
    });
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.PROCUREMENT_WRITE),
  validate(createQuotationSchema),
  asyncHandler(async (req, res) => {
    const supplier = await Supplier.findOne({
      _id: req.body.supplierId,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!supplier) throw notFound('Supplier not found in organization');
    if (supplier.status === 'archived') {
      throw badRequest('Cannot create a quotation for an archived supplier', 'SUPPLIER_ARCHIVED');
    }

    const productIds = req.body.lineItems.map((i) => i.productId).filter(Boolean);
    if (productIds.length > 0) {
      await assertAllExistInOrg(Product, req.tenant.organizationId, productIds, 'product');
    }

    const normalizedQuotationNumber = normalizeDocumentIdentifier(req.body.quotationNumber);
    const existing = await Quotation.findOne({
      organizationId: req.tenant.organizationId,
      supplierId: supplier._id,
      normalizedQuotationNumber,
    }).lean();
    if (existing) {
      throw conflict(
        `Quotation "${req.body.quotationNumber}" already exists for supplier "${supplier.name}"`,
        'DUPLICATE_QUOTATION',
      );
    }

    const totals = computeLineItemsTotals(req.body.lineItems);
    const quotation = await Quotation.create({
      organizationId: req.tenant.organizationId,
      supplierId: supplier._id,
      quotationNumber: req.body.quotationNumber,
      normalizedQuotationNumber,
      quotationDate: req.body.quotationDate ? new Date(req.body.quotationDate) : new Date(),
      validUntil: req.body.validUntil ? new Date(req.body.validUntil) : null,
      leadTimeDays: req.body.leadTimeDays ?? null,
      paymentTerms: req.body.paymentTerms,
      currency: req.body.currency,
      lineItems: totals.lineItems,
      subtotalMinor: totals.subtotalMinor,
      taxMinor: totals.taxMinor,
      totalAmountMinor: totals.totalAmountMinor,
      notes: req.body.notes,
      status: 'active',
      approvedByUserId: req.user.id,
      approvedAt: new Date(),
    });

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'quotation',
      entityId: String(quotation._id),
      action: 'quotation_created',
      afterState: {
        quotationNumber: quotation.quotationNumber,
        supplier: supplier.name,
        totalAmountMinor: quotation.totalAmountMinor,
      },
      correlationId: req.correlationId,
    });

    return res.status(201).json({ quotation: { ...quotation.toObject(), id: String(quotation._id) } });
  }),
);

router.post(
  '/:id/convert-to-po',
  requirePermission(PERMISSIONS.PROCUREMENT_WRITE),
  validate(convertToPoSchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid quotation ID');

    const result = await withTransaction(async (session) => {
      const quotation = await Quotation.findOne({
        _id: req.params.id,
        organizationId: req.tenant.organizationId,
      }).session(session);
      if (!quotation) throw notFound('Quotation not found');
      if (quotation.status === 'converted' && quotation.convertedPoId) {
        throw conflict('Quotation has already been converted to a Purchase Order', 'ALREADY_CONVERTED');
      }

      const [supplier, warehouse] = await Promise.all([
        Supplier.findOne({ _id: quotation.supplierId, organizationId: req.tenant.organizationId }).session(session).lean(),
        Warehouse.findOne({ _id: req.body.warehouseId, organizationId: req.tenant.organizationId }).session(session).lean(),
      ]);
      if (!supplier) throw notFound('Supplier not found');
      if (!warehouse) throw notFound('Warehouse not found in organization');
      if (warehouse.status === 'archived') {
        throw badRequest('Cannot convert quotation to PO for an archived warehouse', 'WAREHOUSE_ARCHIVED');
      }

      const normalizedOrderNumber = normalizeDocumentIdentifier(req.body.orderNumber);
      const dupPo = await PurchaseOrder.findOne({
        organizationId: req.tenant.organizationId,
        normalizedOrderNumber,
      }).session(session).lean();
      if (dupPo) {
        throw conflict(`Purchase order "${req.body.orderNumber}" already exists`, 'DUPLICATE_PO');
      }

      const totals = computeLineItemsTotals(
        quotation.lineItems.map((l) => ({
          productId: l.productId || null,
          description: l.description,
          quantity: l.quantity,
          unit: l.unit || 'unit',
          unitPriceMinor: l.unitPriceMinor,
          discountPercent: l.discountPercent || 0,
          taxPercent: l.taxPercent || 0,
        })),
      );

      const [po] = await PurchaseOrder.create(
        [
          {
            organizationId: req.tenant.organizationId,
            supplierId: supplier._id,
            warehouseId: warehouse._id,
            orderNumber: req.body.orderNumber,
            normalizedOrderNumber,
            orderDate: new Date(),
            promisedDeliveryDate: new Date(req.body.promisedDeliveryDate),
            status: 'draft',
            currency: quotation.currency,
            lineItems: totals.lineItems,
            subtotalMinor: totals.subtotalMinor,
            taxMinor: totals.taxMinor,
            totalAmountMinor: totals.totalAmountMinor,
            notes: req.body.notes || `Converted from Quotation ${quotation.quotationNumber}`,
            createdByUserId: req.user.id,
          },
        ],
        { session },
      );

      quotation.status = 'converted';
      quotation.convertedPoId = po._id;
      await quotation.save({ session });

      await recordAuditLog(
        {
          organizationId: req.tenant.organizationId,
          userId: req.user.id,
          entityType: 'quotation',
          entityId: String(quotation._id),
          action: 'quotation_converted_to_po',
          afterState: {
            quotationNumber: quotation.quotationNumber,
            purchaseOrderId: String(po._id),
            orderNumber: po.orderNumber,
          },
          correlationId: req.correlationId,
        },
        session,
      );

      return { quotation, po };
    });

    return res.status(201).json({
      quotation: { ...result.quotation.toObject(), id: String(result.quotation._id) },
      purchaseOrder: { ...result.po.toObject(), id: String(result.po._id) },
    });
  }),
);

router.patch(
  '/:id/status',
  requirePermission(PERMISSIONS.PROCUREMENT_WRITE),
  validate(updateStatusSchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid quotation ID');
    const quotation = await Quotation.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    });
    if (!quotation) throw notFound('Quotation not found');
    const prev = quotation.status;
    quotation.status = req.body.status;
    await quotation.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'quotation',
      entityId: String(quotation._id),
      action: 'quotation_status_changed',
      beforeState: { status: prev },
      afterState: { status: quotation.status },
      correlationId: req.correlationId,
    });

    return res.json({ quotation: { ...quotation.toObject(), id: String(quotation._id) } });
  }),
);

export default router;
