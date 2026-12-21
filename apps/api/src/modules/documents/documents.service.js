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
  PurchaseOrder,
  Supplier,
} from '../../database/models/index.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { createNotification } from '../../services/notification.service.js';
import { isQueueConfigured } from '../../services/queue.service.js';
import { getStorageAdapter, getStorageAdapterForDriver } from '../../services/storage/storageAdapter.js';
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

export async function verifySignedUploadRequest(req, _res, next) {
  const doc = await Document.findById(req.params.id);
  if (!doc) throw notFound('Document not found');
  if (['completed', 'rejected'].includes(doc.processingStatus)) {
    throw conflict('Cannot overwrite binary for a finalized document', 'DOCUMENT_FINALIZED');
  }
  if (doc.storageDriver !== 'local') {
    throw badRequest('Direct binary API upload is only used for local storage documents', 'UNSUPPORTED_UPLOAD_MODE');
  }
  const storage = getStorageAdapterForDriver('local');
  const isValid = storage.verifySignedUploadToken({
    token: String(req.query.token || ''),
    documentId: String(doc._id),
    organizationId: String(doc.organizationId),
    storageKey: doc.storageKey,
    mimeType: doc.mimeType,
  });
  if (!isValid) throw unauthorized('Invalid or expired upload token', 'INVALID_UPLOAD_TOKEN');
  req.uploadDocument = doc;
  return next();
}

export async function storeSignedBinaryUpload({ documentId, token, rawBody, preloadedDoc = null }) {
  const doc = preloadedDoc || (await Document.findById(documentId));
  if (!doc) throw notFound('Document not found');
  if (['completed', 'rejected'].includes(doc.processingStatus)) {
    throw conflict('Cannot overwrite binary for a finalized document', 'DOCUMENT_FINALIZED');
  }
  if (doc.storageDriver !== 'local') {
    throw badRequest('Direct binary API upload is only used for local storage documents', 'UNSUPPORTED_UPLOAD_MODE');
  }

  const storage = getStorageAdapterForDriver('local');
  if (!preloadedDoc) {
    const isValid = storage.verifySignedUploadToken({
      token,
      documentId: String(doc._id),
      organizationId: String(doc.organizationId),
      storageKey: doc.storageKey,
      mimeType: doc.mimeType,
    });
    if (!isValid) throw unauthorized('Invalid or expired upload token', 'INVALID_UPLOAD_TOKEN');
  }

  const buffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody || '');
  if (buffer.length > env.maxUploadBytes) {
    throw badRequest('Uploaded file exceeds maximum allowed size', 'FILE_TOO_LARGE');
  }

  const check = validateFileMagicBytes(buffer, doc.mimeType);
  if (!check.valid) {
    throw badRequest(check.reason || 'File signature validation failed', 'INVALID_FILE_SIGNATURE');
  }

  const stored = await storage.putObject(doc.storageKey, buffer, { contentType: doc.mimeType });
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

  const upload = await storage.createUploadTarget({
    documentId: String(doc._id),
    organizationId: String(doc.organizationId),
    storageKey: doc.storageKey,
    mimeType: doc.mimeType,
    fileSize: doc.fileSize,
    ttlSeconds: env.S3_PRESIGN_EXPIRES_SECONDS || 600,
  });

  return {
    document: toPublicDoc(doc),
    upload,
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
  if (doc.processingStatus === 'awaiting_review' && doc.uploadCompletedAt) {
    return { document: toPublicDoc(doc), duplicate: Boolean(doc.isDuplicate), alreadyCompleted: true };
  }

  const storage = getStorageAdapterForDriver(doc.storageDriver);
  const stat = await storage.inspectUploadedObject(doc.storageKey, {
    maxPeekBytes: 4096,
    maxBytes: env.maxUploadBytes,
  });
  if (!stat.exists) {
    throw badRequest(
      'Uploaded file not found in storage. Complete PUT upload first.',
      'UPLOAD_INCOMPLETE',
    );
  }

  if (stat.oversized || stat.size <= 0 || stat.size > env.maxUploadBytes) {
    await storage.deleteObject(doc.storageKey).catch(() => {});
    doc.processingStatus = 'failed';
    doc.lastErrorCode = 'FILE_TOO_LARGE';
    await doc.save();
    throw badRequest(
      `Uploaded file exceeds allowed size limit (${env.MAX_UPLOAD_SIZE_MB} MB)`,
      'FILE_TOO_LARGE',
    );
  }

  // Enforce magic-byte validation even on direct presigned S3/R2/MinIO uploads
  const signatureCheck = validateFileMagicBytes(stat.headerBytes, doc.mimeType);
  if (!signatureCheck.valid) {
    await storage.deleteObject(doc.storageKey).catch(() => {});
    doc.processingStatus = 'failed';
    doc.lastErrorCode = 'INVALID_FILE_SIGNATURE';
    await doc.save();
    throw badRequest(
      signatureCheck.reason || 'File signature validation failed',
      'INVALID_FILE_SIGNATURE',
    );
  }

  const existingDuplicate = await Document.findOne({
    organizationId,
    fileHash: stat.sha256,
    _id: { $ne: doc._id },
  }).lean();

  return withTransaction(async (session) => {
    doc.lastErrorCode = null;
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
              ? `File verified in ${storage.driverName === 's3' ? 'S3 object storage' : 'local storage'} and queued for BullMQ verification. Automated OCR/NLP runs once Phase C Python AI services are enabled; manual review/entry is ready now.`
              : `File verified and stored in ${storage.driverName === 's3' ? 'S3 object storage' : 'local storage'}. Automated OCR/NLP runs once BullMQ + Python AI services are enabled; manual review/entry is ready now.`,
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

  const beforeState = {
    supplierId: doc.supplierId ? String(doc.supplierId) : null,
    invoiceNumber: prev.invoiceNumber || '',
    invoiceDate: prev.invoiceDate || '',
    paymentTerms: prev.paymentTerms || '',
    supplierTaxId: prev.supplierTaxId || '',
    currency: prev.currency || '',
    lineItemCount: Array.isArray(prev.lineItems) ? prev.lineItems.length : 0,
    notes: prev.notes || '',
  };

  if (payload.markAwaitingReview !== false) {
    doc.processingStatus = 'awaiting_review';
  }
  await doc.save();

  await recordAuditLog({
    organizationId,
    userId,
    entityType: 'document',
    entityId: String(doc._id),
    action: 'document_extraction_updated',
    beforeState,
    afterState: {
      supplierId: doc.supplierId ? String(doc.supplierId) : null,
      invoiceNumber: doc.extraction?.invoiceNumber || '',
      invoiceDate: doc.extraction?.invoiceDate || '',
      paymentTerms: doc.extraction?.paymentTerms || '',
      supplierTaxId: doc.extraction?.supplierTaxId || '',
      currency: doc.extraction?.currency || '',
      lineItemCount: Array.isArray(doc.extraction?.lineItems) ? doc.extraction.lineItems.length : 0,
      notes: doc.extraction?.notes || '',
    },
  });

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
    if (doc.processingStatus === 'uploaded' || doc.processingStatus === 'failed') {
      throw badRequest(
        'Document upload must be completed successfully before approval',
        'UPLOAD_INCOMPLETE',
      );
    }

    if (payload.extraction) {
      const ext = payload.extraction;
      if (ext.supplierId !== undefined) {
        if (ext.supplierId) {
          await findTenantEntityOrThrow(Supplier, organizationId, ext.supplierId, {
            label: 'Supplier',
            session,
          });
        }
        doc.supplierId = ext.supplierId;
      }
      if (Array.isArray(ext.lineItems)) {
        const productIds = ext.lineItems.map((l) => l.productId).filter(Boolean);
        if (productIds.length > 0) {
          await assertAllExistInOrg(Product, organizationId, productIds, 'product', session);
        }
      }
      const prevExt = doc.extraction?.toObject?.() || {};
      doc.extraction = {
        ...prevExt,
        source: 'manual',
        ...(ext.supplierName !== undefined ? { supplierName: ext.supplierName } : {}),
        ...(ext.invoiceNumber !== undefined ? { invoiceNumber: ext.invoiceNumber } : {}),
        ...(ext.invoiceDate !== undefined ? { invoiceDate: ext.invoiceDate } : {}),
        ...(ext.paymentTerms !== undefined ? { paymentTerms: ext.paymentTerms } : {}),
        ...(ext.supplierTaxId !== undefined ? { supplierTaxId: ext.supplierTaxId } : {}),
        ...(ext.currency !== undefined ? { currency: ext.currency } : {}),
        ...(ext.lineItems !== undefined ? { lineItems: ext.lineItems } : {}),
        ...(ext.notes !== undefined ? { notes: ext.notes } : {}),
        reviewedByUserId: userId,
        reviewedAt: new Date(),
      };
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

    let linkedPoId = null;
    if (payload.purchaseOrderId) {
      const po = await findTenantEntityOrThrow(
        PurchaseOrder,
        organizationId,
        String(payload.purchaseOrderId),
        { label: 'Purchase order', session },
      );
      if (String(po.supplierId) !== String(supplier._id)) {
        throw badRequest(
          'Linked purchase order belongs to a different supplier',
          'SUPPLIER_PO_MISMATCH',
        );
      }
      linkedPoId = po._id;
    }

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
          purchaseOrderId: linkedPoId,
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
      {
        organizationId,
        entityType: 'document',
        entityId: doc._id,
        status: { $in: ['queued', 'running', 'awaiting_review'] },
      },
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
