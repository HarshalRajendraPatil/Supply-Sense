import { Document, ProcessingJob } from '../../database/models/index.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { getStorageAdapter } from '../../services/storage/storageAdapter.js';
import { sanitizeFileName } from '../../utils/fileValidation.js';
import { buildPaginatedResponse } from '../../utils/pagination.js';
import { toPublicDoc } from '../../utils/serialize.js';
import { findTenantEntityOrThrow } from '../../utils/tenantGuards.js';
import {
  approveDocumentToInvoice,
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
  });
  return res.status(200).json(result);
}

export async function listDocuments(req, res) {
  const { page, limit } = req.query;
  const filter = { organizationId: req.tenant.organizationId };
  if (req.query.documentType) filter.documentType = String(req.query.documentType);
  if (req.query.processingStatus) filter.processingStatus = String(req.query.processingStatus);

  const [items, total] = await Promise.all([
    Document.find(filter)
      .populate('supplierId', 'name code')
      .populate('uploadedByUserId', 'name email')
      .sort({ createdAt: -1 })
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

export async function downloadDocument(req, res) {
  const doc = await findTenantEntityOrThrow(Document, req.tenant.organizationId, req.params.id, {
    label: 'Document',
  });
  const stream = getStorageAdapter().createReadStream(doc.storageKey);

  await recordAuditLog({
    organizationId: req.tenant.organizationId,
    userId: req.user.id,
    entityType: 'document',
    entityId: String(doc._id),
    action: 'document_downloaded',
    correlationId: req.correlationId,
  });

  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFileName(doc.originalFileName)}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  stream.pipe(res);
}

export async function getExtraction(req, res) {
  const doc = await findTenantEntityOrThrow(Document, req.tenant.organizationId, req.params.id, {
    label: 'Document',
    select: 'documentType originalFileName processingStatus isDuplicate extraction approvedInvoiceId supplierId',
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
