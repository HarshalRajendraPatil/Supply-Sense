import { escapeRegExp } from '@supplysense/utils';
import { Document, ProcessingJob, Supplier } from '../../database/models/index.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { getStorageAdapterForDriver } from '../../services/storage/storageAdapter.js';
import { sanitizeFileName } from '../../utils/fileValidation.js';
import { buildPaginatedResponse, resolveSort } from '../../utils/pagination.js';
import { toPublicDoc } from '../../utils/serialize.js';
import { findTenantEntityOrThrow } from '../../utils/tenantGuards.js';
import {
  approveDocumentToInvoice,
  autoFillDocumentFromOcr,
  completeDocumentUpload,
  initiateDocumentUpload,
  rejectDocumentReview,
  serializeDocument,
  storeSignedBinaryUpload,
  updateDocumentExtraction,
} from './documents.service.js';

export async function uploadBinary(req, res) {
  const result = await storeSignedBinaryUpload({
    documentId: req.params.id,
    token: String(req.query.token || ''),
    rawBody: req.body,
    preloadedDoc: req.uploadDocument || null,
  });
  return res.status(200).json(result);
}

export async function listDocuments(req, res) {
  const { page, limit, search, sortBy, sortOrder } = req.query;
  const filter = { organizationId: req.tenant.organizationId };
  if (req.query.documentType) filter.documentType = String(req.query.documentType);
  if (req.query.processingStatus) filter.processingStatus = String(req.query.processingStatus);

  if (search) {
    const rx = new RegExp(escapeRegExp(search), 'i');
    const matchingSuppliers = await Supplier.find({
      organizationId: req.tenant.organizationId,
      $or: [{ name: rx }, { code: rx }],
    })
      .select('_id')
      .lean();
    filter.$or = [
      { originalFileName: rx },
      { documentType: rx },
      { processingStatus: rx },
      { 'extraction.invoiceNumber': rx },
      ...(matchingSuppliers.length > 0
        ? [{ supplierId: { $in: matchingSuppliers.map((s) => s._id) } }]
        : []),
    ];
  }

  const sort = resolveSort(
    sortBy,
    sortOrder,
    ['originalFileName', 'documentType', 'fileSize', 'processingStatus', 'createdAt'],
    { createdAt: -1 },
  );

  const [items, total] = await Promise.all([
    Document.find(filter)
      .populate('supplierId', 'name code')
      .populate('uploadedByUserId', 'name email')
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Document.countDocuments(filter),
  ]);

  return res.json(buildPaginatedResponse({ items: items.map(serializeDocument), total, page, limit }));
}

export async function initiateUpload(req, res) {
  const result = await initiateDocumentUpload({
    organizationId: req.tenant.organizationId,
    userId: req.user.id,
    ...req.body,
  });
  return res.status(201).json(result);
}

export async function completeUpload(req, res) {
  const result = await completeDocumentUpload({
    organizationId: req.tenant.organizationId,
    userId: req.user.id,
    documentId: req.params.id,
    correlationId: req.correlationId,
  });
  return res.json(result);
}

export async function getDocument(req, res) {
  const doc = await Document.findOne({
    _id: req.params.id,
    organizationId: req.tenant.organizationId,
  })
    .populate('supplierId', 'name code')
    .populate('uploadedByUserId', 'name email')
    .lean();
  if (!doc) {
    await findTenantEntityOrThrow(Document, req.tenant.organizationId, req.params.id, { label: 'Document' });
  }
  return res.json({ document: serializeDocument(doc) });
}

export async function getDocumentStatus(req, res) {
  const doc = await findTenantEntityOrThrow(Document, req.tenant.organizationId, req.params.id, {
    label: 'Document',
    select: 'processingStatus isDuplicate lastErrorCode uploadCompletedAt updatedAt',
  });
  const job = await ProcessingJob.findOne({
    organizationId: req.tenant.organizationId,
    entityType: 'document',
    entityId: doc._id,
  })
    .sort({ createdAt: -1 })
    .lean();

  return res.json({
    processingStatus: doc.processingStatus,
    isDuplicate: doc.isDuplicate,
    lastErrorCode: doc.lastErrorCode,
    job: toPublicDoc(job),
  });
}

export async function downloadDocument(req, res, next) {
  const doc = await findTenantEntityOrThrow(Document, req.tenant.organizationId, req.params.id, {
    label: 'Document',
  });
  const adapter = getStorageAdapterForDriver(doc.storageDriver);
  const safeFileName = sanitizeFileName(doc.originalFileName);

  if (req.query.mode === 'url') {
    const presigned = await adapter.createPresignedDownloadUrl({
      storageKey: doc.storageKey,
      fileName: safeFileName,
      mimeType: doc.mimeType,
      ttlSeconds: 300,
    });
    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      entityType: 'document',
      entityId: String(doc._id),
      action: 'document_downloaded',
      correlationId: req.correlationId,
    });
    if (presigned) {
      return res.json({ download: presigned });
    }
    return res.json({
      download: {
        mode: 'stream',
        method: 'GET',
        url: `/api/v1/documents/${doc._id}/download`,
        fileName: safeFileName,
        contentType: doc.mimeType,
      },
    });
  }

  const stream = await adapter.getReadStream(doc.storageKey);
  await recordAuditLog({
    organizationId: req.tenant.organizationId,
    userId: req.user.id,
    entityType: 'document',
    entityId: String(doc._id),
    action: 'document_downloaded',
    correlationId: req.correlationId,
  });
  stream.on('error', (err) => {
    if (!res.headersSent) next(err);
    else res.destroy(err);
  });

  const disposition =
    req.query.inline === '1' || req.query.inline === 'true' ? 'inline' : 'attachment';
  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('Content-Disposition', `${disposition}; filename="${safeFileName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  stream.pipe(res);
}

export async function getExtraction(req, res) {
  const doc = await findTenantEntityOrThrow(Document, req.tenant.organizationId, req.params.id, {
    label: 'Document',
    select:
      'documentType originalFileName mimeType fileSize fileHash processingStatus isDuplicate extraction ocr approvedInvoiceId approvedPurchaseOrderId approvedQuotationId approvedDeliveryId supplierId',
  });
  return res.json({ documentId: String(doc._id), ...doc });
}

export async function patchExtraction(req, res) {
  const document = await updateDocumentExtraction({
    organizationId: req.tenant.organizationId,
    userId: req.user.id,
    documentId: req.params.id,
    payload: req.body,
  });
  return res.json({ document });
}

export async function autoFillExtraction(req, res) {
  const result = await autoFillDocumentFromOcr({
    organizationId: req.tenant.organizationId,
    userId: req.user.id,
    documentId: req.params.id,
    correlationId: req.correlationId,
  });
  return res.json(result);
}

export async function approveDocument(req, res) {
  const result = await approveDocumentToInvoice({
    organizationId: req.tenant.organizationId,
    userId: req.user.id,
    documentId: req.params.id,
    payload: req.body,
    correlationId: req.correlationId,
  });
  return res.json(result);
}

export async function rejectDocument(req, res) {
  const result = await rejectDocumentReview({
    organizationId: req.tenant.organizationId,
    userId: req.user.id,
    documentId: req.params.id,
    reason: req.body.reason,
    correlationId: req.correlationId,
  });
  return res.json(result);
}
