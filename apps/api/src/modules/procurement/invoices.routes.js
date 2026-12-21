import express from 'express';
import {
  createInvoiceSchema,
  objectIdSchema,
  paginationQuerySchema,
  PERMISSIONS,
  updateInvoiceApprovalSchema,
} from '@supplysense/contracts';
import { computeInvoicePoComparison, escapeRegExp, normalizeDocumentIdentifier } from '@supplysense/utils';
import { Document, Invoice, Product, PurchaseOrder, Supplier } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { badRequest, conflict, notFound } from '../../utils/AppError.js';
import { assertAllExistInOrg } from '../../utils/tenantGuards.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { buildPaginatedResponse, resolveSort } from '../../utils/pagination.js';
import { computeLineItemsTotals } from './procurement.service.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.PROCUREMENT_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search, sortBy, sortOrder } = req.query;
    const filter = { organizationId: req.tenant.organizationId };
    if (req.query.approvalStatus) filter.approvalStatus = String(req.query.approvalStatus);
    if (req.query.supplierId) {
      if (!objectIdSchema.safeParse(req.query.supplierId).success) {
        throw badRequest('Invalid supplierId filter', 'INVALID_ID');
      }
      filter.supplierId = req.query.supplierId;
    }
    if (search) {
      const rx = new RegExp(escapeRegExp(search), 'i');
      const [matchingSuppliers, matchingPos] = await Promise.all([
        Supplier.find({
          organizationId: req.tenant.organizationId,
          $or: [{ name: rx }, { code: rx }],
        })
          .select('_id')
          .lean(),
        PurchaseOrder.find({
          organizationId: req.tenant.organizationId,
          orderNumber: rx,
        })
          .select('_id')
          .lean(),
      ]);
      filter.$or = [
        { invoiceNumber: rx },
        { supplierTaxId: rx },
        { notes: rx },
        { approvalStatus: rx },
        ...(matchingSuppliers.length > 0
          ? [{ supplierId: { $in: matchingSuppliers.map((s) => s._id) } }]
          : []),
        ...(matchingPos.length > 0
          ? [{ purchaseOrderId: { $in: matchingPos.map((p) => p._id) } }]
          : []),
      ];
    }

    const sort = resolveSort(
      sortBy,
      sortOrder,
      ['invoiceNumber', 'invoiceDate', 'totalAmountMinor', 'approvalStatus', 'createdAt'],
      { invoiceDate: -1, createdAt: -1 },
    );

    const [items, total] = await Promise.all([
      Invoice.find(filter)
        .populate('supplierId', 'name code')
        .populate('purchaseOrderId', 'orderNumber status supplierId currency subtotalMinor taxMinor totalAmountMinor lineItems')
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Invoice.countDocuments(filter),
    ]);

    return res.json(
      buildPaginatedResponse({
        items: items.map((inv) => {
          const poObj = inv.purchaseOrderId && typeof inv.purchaseOrderId === 'object' ? inv.purchaseOrderId : null;
          const cmp = poObj ? computeInvoicePoComparison(inv, poObj) : null;
          return {
            ...inv,
            id: String(inv._id),
            supplier: inv.supplierId ? { ...inv.supplierId, id: String(inv.supplierId._id) } : null,
            purchaseOrder: poObj
              ? {
                  id: String(poObj._id),
                  orderNumber: poObj.orderNumber,
                  status: poObj.status,
                  currency: poObj.currency,
                  totalAmountMinor: poObj.totalAmountMinor,
                }
              : null,
            poVarianceSummary: cmp
              ? {
                  overallStatus: cmp.overallStatus,
                  varianceCount: cmp.varianceCount,
                  totalDiffMinor: cmp.totalDiffMinor,
                  currencyMismatch: cmp.currencyMismatch,
                }
              : null,
          };
        }),
        total,
        page,
        limit,
      }),
    );
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.PROCUREMENT_WRITE),
  validate(createInvoiceSchema),
  asyncHandler(async (req, res) => {
    const supplier = await Supplier.findOne({
      _id: req.body.supplierId,
      organizationId: req.tenant.organizationId,
    }).lean();
    if (!supplier) throw notFound('Supplier not found in organization');
    if (supplier.status === 'archived') {
      throw badRequest('Cannot create an invoice for an archived supplier', 'SUPPLIER_ARCHIVED');
    }

    if (req.body.purchaseOrderId) {
      const po = await PurchaseOrder.findOne({
        _id: req.body.purchaseOrderId,
        organizationId: req.tenant.organizationId,
      }).lean();
      if (!po) throw notFound('Purchase order not found in organization');
      if (String(po.supplierId) !== String(supplier._id)) {
        throw badRequest(
          'Linked purchase order belongs to a different supplier',
          'SUPPLIER_PO_MISMATCH',
        );
      }
    }

    if (req.body.documentId) {
      const doc = await Document.findOne({
        _id: req.body.documentId,
        organizationId: req.tenant.organizationId,
      }).lean();
      if (!doc) throw notFound('Document not found in organization');
    }

    const lineProductIds = req.body.lineItems.map((i) => i.productId).filter(Boolean);
    if (lineProductIds.length > 0) {
      await assertAllExistInOrg(Product, req.tenant.organizationId, lineProductIds, 'product');
    }

    const normalizedInvoiceNumber = normalizeDocumentIdentifier(req.body.invoiceNumber);
    const existing = await Invoice.findOne({
      organizationId: req.tenant.organizationId,
      supplierId: supplier._id,
      normalizedInvoiceNumber,
    }).lean();
    if (existing) {
      throw conflict(
        `Invoice "${req.body.invoiceNumber}" already exists for supplier "${supplier.name}"`,
        'DUPLICATE_INVOICE',
        { existingInvoiceId: String(existing._id) },
      );
    }

    const totals = computeLineItemsTotals(req.body.lineItems);
    const invoice = await Invoice.create({
      organizationId: req.tenant.organizationId,
      supplierId: supplier._id,
      purchaseOrderId: req.body.purchaseOrderId || null,
      documentId: req.body.documentId || null,
      invoiceNumber: req.body.invoiceNumber,
      normalizedInvoiceNumber,
      invoiceDate: new Date(req.body.invoiceDate),
      paymentTerms: req.body.paymentTerms,
      supplierTaxId: req.body.supplierTaxId,
      currency: req.body.currency,
      lineItems: totals.lineItems,
      subtotalMinor: totals.subtotalMinor,
      taxMinor: totals.taxMinor,
      totalAmountMinor: totals.totalAmountMinor,
      notes: req.body.notes,
      approvalStatus: 'pending_review',
    });

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'invoice',
      entityId: String(invoice._id),
      action: 'invoice_created',
      afterState: { invoiceNumber: invoice.invoiceNumber, totalAmountMinor: invoice.totalAmountMinor },
      correlationId: req.correlationId,
    });

    return res.status(201).json({ invoice: { ...invoice.toObject(), id: String(invoice._id) } });
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.PROCUREMENT_READ),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid invoice ID');
    const invoice = await Invoice.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    })
      .populate('supplierId', 'name code email phone')
      .populate({
        path: 'purchaseOrderId',
        select: 'orderNumber status supplierId currency subtotalMinor taxMinor totalAmountMinor lineItems',
        populate: { path: 'lineItems.productId', select: 'sku canonicalName baseUnit' },
      })
      .populate('documentId', 'originalFileName documentType processingStatus')
      .populate('approvedByUserId', 'name email')
      .populate('lineItems.productId', 'sku canonicalName baseUnit')
      .lean();
    if (!invoice) throw notFound('Invoice not found');

    const poObj = invoice.purchaseOrderId && typeof invoice.purchaseOrderId === 'object' ? invoice.purchaseOrderId : null;
    const poComparison = poObj ? computeInvoicePoComparison(invoice, poObj) : null;

    return res.json({
      invoice: {
        ...invoice,
        id: String(invoice._id),
        supplier: invoice.supplierId ? { ...invoice.supplierId, id: String(invoice.supplierId._id) } : null,
        purchaseOrder: poObj
          ? {
              id: String(poObj._id),
              orderNumber: poObj.orderNumber,
              status: poObj.status,
              currency: poObj.currency,
              subtotalMinor: poObj.subtotalMinor,
              taxMinor: poObj.taxMinor,
              totalAmountMinor: poObj.totalAmountMinor,
            }
          : null,
        poComparison,
        document: invoice.documentId ? { ...invoice.documentId, id: String(invoice.documentId._id) } : null,
        approvedBy: invoice.approvedByUserId
          ? { ...invoice.approvedByUserId, id: String(invoice.approvedByUserId._id) }
          : null,
      },
    });
  }),
);

router.patch(
  '/:id/approve',
  requirePermission(PERMISSIONS.INVOICES_APPROVE),
  validate(updateInvoiceApprovalSchema),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid invoice ID');
    const invoice = await Invoice.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
    });
    if (!invoice) throw notFound('Invoice not found');
    if (['approved', 'rejected'].includes(invoice.approvalStatus)) {
      throw badRequest(
        `Invoice is already finalized (${invoice.approvalStatus}) and cannot be changed`,
        'INVOICE_ALREADY_FINALIZED',
      );
    }

    const beforeState = {
      invoiceNumber: invoice.invoiceNumber,
      approvalStatus: invoice.approvalStatus,
      notes: invoice.notes,
    };
    invoice.approvalStatus = req.body.approvalStatus;
    if (req.body.notes) invoice.notes = `${invoice.notes ? `${invoice.notes}\n` : ''}${req.body.notes}`;
    if (req.body.approvalStatus === 'approved') {
      invoice.approvedByUserId = req.user.id;
      invoice.approvedAt = new Date();
    } else {
      invoice.approvedByUserId = null;
      invoice.approvedAt = null;
    }
    await invoice.save();

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'invoice',
      entityId: String(invoice._id),
      action: `invoice_${req.body.approvalStatus}`,
      beforeState,
      afterState: {
        invoiceNumber: invoice.invoiceNumber,
        approvalStatus: invoice.approvalStatus,
        notes: invoice.notes,
      },
      correlationId: req.correlationId,
    });

    return res.json({ invoice: { ...invoice.toObject(), id: String(invoice._id) } });
  }),
);

export default router;
