import crypto from 'node:crypto';
import { normalizeDocumentIdentifier } from '@supplysense/utils';
import { env } from '../../config/env.js';
import { withTransaction } from '../../database/connection.js';
import {
  Document,
  Invoice,
  OutboxEvent,
  ProcessingJob,
  Product,
  Supplier,
} from '../../database/models/index.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { createNotification } from '../../services/notification.service.js';
import { isQueueConfigured } from '../../services/queue.service.js';
import { getStorageAdapter } from '../../services/storage/storageAdapter.js';
import { badRequest, conflict, notFound, unauthorized } from '../../utils/AppError.js';
import {
  getSafeExtensionForMime,
  sanitizeFileName,
  validateFileMagicBytes,
} from '../../utils/fileValidation.js';
import { formatPopulatedRef, toPublicDoc } from '../../utils/serialize.js';
import { assertAllExistInOrg, findTenantEntityOrThrow } from '../../utils/tenantGuards.js';
import { computeLineItemsTotals } from '../procurement/procurement.service.js';

export function serializeDocument(doc) {
  const plain = toPublicDoc(doc);
  if (!plain) return null;
  return {
    ...plain,
    supplier: formatPopulatedRef(plain.supplierId, ['name', 'code']),
    uploadedBy: formatPopulatedRef(plain.uploadedByUserId, ['name', 'email']),
  };
}

export async function storeSignedBinaryUpload({ documentId, token, rawBody }) {
  const doc = await Document.findById(documentId);
  if (!doc) throw notFound('Document not found');

  const storage = getStorageAdapter();
  const isValid = storage.verifySignedUploadToken({
    token,
    documentId: String(doc._id),
    organizationId: String(doc.organizationId),
    storageKey: doc.storageKey,
    mimeType: doc.mimeType,
  });
  if (!isValid) throw unauthorized('Invalid or expired upload token', 'INVALID_UPLOAD_TOKEN');

  const buffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody || '');
  if (buffer.length > env.maxUploadBytes) {
    throw badRequest('Uploaded file exceeds maximum allowed size', 'FILE_TOO_LARGE');
  }

  const check = validateFileMagicBytes(buffer, doc.mimeType);
  if (!check.valid) {
    throw badRequest(check.reason || 'File signature validation failed', 'INVALID_FILE_SIGNATURE');
  }

  const stored = await storage.putObject(doc.storageKey, buffer);
  doc.fileSize = stored.size;
  doc.fileHash = stored.sha256;
  await doc.save();

  return { uploaded: true, size: stored.size, sha256: stored.sha256 };
}

export async function initiateDocumentUpload({
  organizationId,
  userId,
  documentType,
  originalFileName,
  mimeType,
  fileSize,
  supplierId,
}) {
  if (fileSize > env.maxUploadBytes) {
    throw badRequest(
      `File exceeds max upload limit of ${env.MAX_UPLOAD_SIZE_MB} MB`,
      'FILE_TOO_LARGE',
    );
  }
  if (supplierId) {
    await findTenantEntityOrThrow(Supplier, organizationId, supplierId, { label: 'Supplier' });
  }

  const storage = getStorageAdapter();
  const ext = getSafeExtensionForMime(mimeType);
  const storageKey = `${organizationId}/${crypto.randomUUID()}${ext}`;

  const doc = await Document.create({
    organizationId,
    supplierId: supplierId || null,
    documentType,
    originalFileName: sanitizeFileName(originalFileName),
    storageDriver: storage.driverName,
    storageKey,
    mimeType,
    fileSize,
    processingStatus: 'uploaded',
    uploadedByUserId: userId,
  });

  const signed = storage.createSignedUploadToken({
    documentId: String(doc._id),
    organizationId: String(doc.organizationId),
    storageKey: doc.storageKey,
    mimeType: doc.mimeType,
    ttlSeconds: 600,
  });

  return {
    document: toPublicDoc(doc),
    upload: {
      method: 'PUT',
      url: `/api/v1/documents/${doc._id}/upload/binary?token=${encodeURIComponent(signed.token)}`,
      expiresAt: signed.expiresAt,
      contentType: doc.mimeType,
    },
  };
}

export async function completeDocumentUpload({ organizationId, userId, documentId, correlationId }) {
  const doc = await findTenantEntityOrThrow(Document, organizationId, documentId, {
    label: 'Document',
    lean: false,
  });

  if (doc.processingStatus === 'completed' || doc.processingStatus === 'rejected') {
    throw conflict(
      `Cannot complete upload for a finalized document (${doc.processingStatus})`,
      'DOCUMENT_FINALIZED',
    );
  }

  const stat = await getStorageAdapter().statObject(doc.storageKey);
  if (!stat.exists) {
    throw badRequest(
      'Uploaded file not found in storage. Complete PUT upload first.',
      'UPLOAD_INCOMPLETE',
    );
  }

  const existingDuplicate = await Document.findOne({
    organizationId,
    fileHash: stat.sha256,
    _id: { $ne: doc._id },
  }).lean();

  return withTransaction(async (session) => {
    doc.fileSize = stat.size;
    doc.fileHash = stat.sha256;
    doc.uploadCompletedAt = new Date();
    doc.isDuplicate = Boolean(existingDuplicate);
    doc.duplicateOfDocumentId = existingDuplicate ? existingDuplicate._id : null;
    doc.processingStatus = 'awaiting_review';
    await doc.save({ session });

    const [job] = await ProcessingJob.create(
      [
        {
          organizationId,
          jobType: 'document_ocr_nlp',
          stage: isQueueConfigured() ? 'outbox_pending' : 'pending_worker_setup',
          entityType: 'document',
          entityId: doc._id,
          bullmqQueue: 'document-processing',
          status: 'awaiting_review',
          idempotencyKey: `doc-ocr-${doc._id}`,
          correlationId,
          progress: 100,
          safeMessage: existingDuplicate
            ? 'Duplicate file hash detected. Review manually before approving.'
            : isQueueConfigured()
              ? 'File verified and queued for BullMQ verification. Automated OCR/NLP runs once Phase C Python AI services are enabled; manual review/entry is ready now.'
              : 'File verified and stored locally. Automated OCR/NLP runs once BullMQ + Python AI services are enabled; manual review/entry is ready now.',
          requestedByUserId: userId,
        },
      ],
      { session },
    );

    await OutboxEvent.create(
      [
        {
          organizationId,
          eventType: 'document.upload.completed',
          aggregateType: 'document',
          aggregateId: doc._id,
          status: 'pending',
          maxAttempts: env.OUTBOX_MAX_ATTEMPTS,
          payload: {
            documentId: String(doc._id),
            processingJobId: String(job._id),
            idempotencyKey: `doc-ocr-${doc._id}`,
            fileHash: stat.sha256,
            correlationId,
            requestedByUserId: userId ? String(userId) : null,
          },
        },
      ],
      { session },
    );

    await createNotification(
      {
        organizationId,
        type: 'document_review_needed',
        severity: existingDuplicate ? 'warning' : 'info',
        title: existingDuplicate
          ? `Duplicate Document Flagged: ${doc.originalFileName}`
          : `Document Ready for Review: ${doc.originalFileName}`,
        message: existingDuplicate
          ? 'A document with the identical SHA-256 hash already exists in your organization.'
          : 'Uploaded safely. Open Documents to review or enter extracted fields.',
        link: '/documents',
        dedupeKey: `doc_review:${doc._id}`,
      },
      session,
    );

    await recordAuditLog(
      {
        organizationId,
        userId,
        entityType: 'document',
        entityId: String(doc._id),
        action: 'document_upload_completed',
        afterState: { fileHash: stat.sha256, isDuplicate: doc.isDuplicate },
        correlationId,
      },
      session,
    );

    return { document: toPublicDoc(doc), job: toPublicDoc(job) };
  });
}

export async function updateDocumentExtraction({ organizationId, userId, documentId, payload }) {
  const doc = await findTenantEntityOrThrow(Document, organizationId, documentId, {
    label: 'Document',
    lean: false,
  });
  if (doc.processingStatus === 'completed') {
    throw badRequest('Approved document extraction cannot be edited', 'ALREADY_APPROVED');
  }
  if (doc.processingStatus === 'rejected') {
    throw conflict('Rejected document extraction cannot be edited', 'DOCUMENT_REJECTED');
  }

  if (payload.supplierId !== undefined) {
    if (payload.supplierId) {
      await findTenantEntityOrThrow(Supplier, organizationId, payload.supplierId, {
        label: 'Supplier',
      });
    }
    doc.supplierId = payload.supplierId;
  }

  if (Array.isArray(payload.lineItems)) {
    const productIds = payload.lineItems.map((l) => l.productId).filter(Boolean);
    if (productIds.length > 0) {
      await assertAllExistInOrg(Product, organizationId, productIds, 'product');
    }
  }

  const prev = doc.extraction?.toObject?.() || {};
  doc.extraction = {
    ...prev,
    source: 'manual',
    ...(payload.supplierName !== undefined ? { supplierName: payload.supplierName } : {}),
    ...(payload.invoiceNumber !== undefined ? { invoiceNumber: payload.invoiceNumber } : {}),
    ...(payload.invoiceDate !== undefined ? { invoiceDate: payload.invoiceDate } : {}),
    ...(payload.paymentTerms !== undefined ? { paymentTerms: payload.paymentTerms } : {}),
    ...(payload.supplierTaxId !== undefined ? { supplierTaxId: payload.supplierTaxId } : {}),
    ...(payload.currency !== undefined ? { currency: payload.currency } : {}),
    ...(payload.lineItems !== undefined ? { lineItems: payload.lineItems } : {}),
    ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
    reviewedByUserId: userId,
    reviewedAt: new Date(),
  };

  if (payload.markAwaitingReview !== false) {
    doc.processingStatus = 'awaiting_review';
  }
  await doc.save();

  return toPublicDoc(doc);
}

export async function approveDocumentToInvoice({
  organizationId,
  userId,
  documentId,
  payload,
  correlationId,
}) {
  return withTransaction(async (session) => {
    const doc = await findTenantEntityOrThrow(Document, organizationId, documentId, {
      label: 'Document',
      lean: false,
      session,
    });
    if (doc.processingStatus === 'completed' && doc.approvedInvoiceId) {
      throw conflict('Document has already been approved', 'ALREADY_APPROVED');
    }
    if (doc.processingStatus === 'rejected') {
      throw conflict('Rejected document cannot be approved', 'DOCUMENT_REJECTED');
    }

    const supplierId = payload.supplierId || doc.supplierId;
    const invoiceNumber = payload.invoiceNumber || doc.extraction?.invoiceNumber;
    const invoiceDate = payload.invoiceDate || doc.extraction?.invoiceDate || new Date().toISOString();
    const lineItems = doc.extraction?.lineItems || [];

    if (!supplierId || !invoiceNumber || lineItems.length === 0) {
      throw badRequest(
        'Supplier, invoice number, and at least one extracted line item are required before approval',
        'INCOMPLETE_EXTRACTION',
      );
    }

    const supplier = await findTenantEntityOrThrow(Supplier, organizationId, String(supplierId), {
      label: 'Supplier',
      session,
    });

    const normalizedInvoiceNumber = normalizeDocumentIdentifier(invoiceNumber);
    const dupInvoice = await Invoice.findOne({
      organizationId,
      supplierId: supplier._id,
      normalizedInvoiceNumber,
    })
      .session(session)
      .lean();
    if (dupInvoice) {
      throw conflict(
        `Invoice "${invoiceNumber}" already exists for supplier "${supplier.name}"`,
        'DUPLICATE_INVOICE',
      );
    }

    const totals = computeLineItemsTotals(
      lineItems.map((l) => ({
        productId: l.productId || null,
        description: l.description,
        quantity: l.quantity,
        unit: l.unit || 'unit',
        unitPriceMinor: l.unitPriceMinor,
        discountPercent: l.discountPercent || 0,
        taxPercent: l.taxPercent || 0,
        confidence: l.confidence ?? null,
      })),
    );

    const [invoice] = await Invoice.create(
      [
        {
          organizationId,
          supplierId: supplier._id,
          purchaseOrderId: payload.purchaseOrderId || null,
          documentId: doc._id,
          invoiceNumber,
          normalizedInvoiceNumber,
          invoiceDate: new Date(invoiceDate),
          paymentTerms: doc.extraction?.paymentTerms || 'Net 30',
          supplierTaxId: doc.extraction?.supplierTaxId || '',
          currency: payload.currency || doc.extraction?.currency || 'INR',
          lineItems: totals.lineItems,
          subtotalMinor: totals.subtotalMinor,
          taxMinor: totals.taxMinor,
          totalAmountMinor: totals.totalAmountMinor,
          approvalStatus: 'approved',
          notes: payload.notes || doc.extraction?.notes || '',
          approvedByUserId: userId,
          approvedAt: new Date(),
        },
      ],
      { session },
    );

    doc.supplierId = supplier._id;
    doc.processingStatus = 'completed';
    doc.approvedInvoiceId = invoice._id;
    await doc.save({ session });

    await ProcessingJob.updateMany(
      { organizationId, entityType: 'document', entityId: doc._id },
      { $set: { status: 'completed', completedAt: new Date() } },
      { session },
    );

    await recordAuditLog(
      {
        organizationId,
        userId,
        entityType: 'document',
        entityId: String(doc._id),
        action: 'document_approved',
        afterState: { invoiceId: String(invoice._id), invoiceNumber },
        correlationId,
      },
      session,
    );

    return { document: toPublicDoc(doc), invoice: toPublicDoc(invoice) };
  });
}

export async function rejectDocumentReview({
  organizationId,
  userId,
  documentId,
  reason = '',
  correlationId,
}) {
  return withTransaction(async (session) => {
    const doc = await findTenantEntityOrThrow(Document, organizationId, documentId, {
      label: 'Document',
      lean: false,
      session,
    });
    if (doc.processingStatus === 'completed' && doc.approvedInvoiceId) {
      throw conflict('Approved document cannot be rejected', 'ALREADY_APPROVED');
    }
    if (doc.processingStatus === 'rejected') {
      throw conflict('Document has already been rejected', 'ALREADY_REJECTED');
    }

    const beforeStatus = doc.processingStatus;
    const trimmedReason = String(reason || '').trim();
    const prev = doc.extraction?.toObject?.() || {};
    const nextNotes = trimmedReason
      ? `${prev.notes ? `${prev.notes}\n` : ''}Rejected: ${trimmedReason}`
      : prev.notes || '';

    doc.processingStatus = 'rejected';
    doc.lastErrorCode = 'MANUALLY_REJECTED';
    doc.extraction = {
      ...prev,
      notes: nextNotes,
      reviewedByUserId: userId,
      reviewedAt: new Date(),
    };
    await doc.save({ session });

    await ProcessingJob.updateMany(
      {
        organizationId,
        entityType: 'document',
        entityId: doc._id,
        status: { $in: ['queued', 'running', 'awaiting_review'] },
      },
      {
        $set: {
          status: 'cancelled',
          safeMessage: trimmedReason
            ? `Rejected during review: ${trimmedReason}`
            : 'Rejected during manual review.',
          completedAt: new Date(),
        },
      },
      { session },
    );

    await recordAuditLog(
      {
        organizationId,
        userId,
        entityType: 'document',
        entityId: String(doc._id),
        action: 'document_rejected',
        beforeState: { processingStatus: beforeStatus },
        afterState: { processingStatus: 'rejected', reason: trimmedReason || null },
        correlationId,
      },
      session,
    );

    return { document: toPublicDoc(doc) };
  });
}
