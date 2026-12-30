import { compactOcrForStorage } from '@supplysense/api/services/aiClient';
import { resolveDocumentEntitiesFromCatalog } from '@supplysense/api/services/entityResolver';

const DEFAULT_MAX_OCR_BYTES = 15 * 1024 * 1024;

async function readStreamToBuffer(stream, maxBytes = DEFAULT_MAX_OCR_BYTES) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      const err = new Error('Document exceeds maximum allowed size for OCR processing');
      err.code = 'FILE_TOO_LARGE';
      throw err;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, totalBytes);
}

function buildOcrFailureRecord({ code, message, status = 'unavailable' }) {
  return {
    status,
    schemaVersion: '1.0.0',
    engineSummary: {},
    pageCount: 0,
    avgConfidence: null,
    needsReview: true,
    reviewReasons: [message],
    untrustedContent: true,
    securityFlags: [],
    rawText: '',
    pages: [],
    tables: [],
    keyValuePairs: [],
    totalProcessingMs: 0,
    processedAt: new Date(),
    errorCode: code || 'AI_UNAVAILABLE',
    errorMessage: message,
  };
}

/**
 * Document-processing BullMQ handler.
 * Verifies the stored file exists, refreshes SHA-256 duplicate metadata, and—when
 * the Phase C Python OCR service is enabled—streams bytes to FastAPI, validates the
 * response with Zod, persists `doc.ocr` (separate from `doc.extraction`), and always
 * routes the document to `awaiting_review` for human approval.
 */
export function createDocumentProcessor({
  Document,
  catalogModels = null,
  storage,
  getStorageForDriver = null,
  aiClient = null,
  createNotification = null,
  maxOcrBytes = DEFAULT_MAX_OCR_BYTES,
  logger = null,
}) {
  return async function handleDocumentProcessing({ data, reportProgress }) {
    const documentId = data.documentId || data.aggregateId;
    if (!documentId || !data.organizationId) {
      const err = new Error('Missing documentId or organizationId in document-processing job payload');
      err.code = 'INVALID_JOB_PAYLOAD';
      throw err;
    }

    await reportProgress(20, 'verifying_file', 'Verifying uploaded file in storage...');
    const doc = await Document.findOne({ _id: documentId, organizationId: data.organizationId });
    if (!doc) {
      return {
        status: 'cancelled',
        progress: 100,
        stage: 'document_not_found',
        safeMessage: 'Document no longer exists in this organization.',
      };
    }

    if (doc.processingStatus === 'completed' || doc.processingStatus === 'rejected') {
      return {
        status: doc.processingStatus === 'completed' ? 'completed' : 'cancelled',
        progress: 100,
        stage: doc.processingStatus,
        safeMessage: `Document already finalized (${doc.processingStatus}).`,
      };
    }

    const activeStorage =
      typeof getStorageForDriver === 'function' ? getStorageForDriver(doc.storageDriver) : storage;
    const stat = await activeStorage.statObject(doc.storageKey);
    if (!stat.exists) {
      const err = new Error('Uploaded file object not found in storage');
      err.code = 'STORAGE_OBJECT_MISSING';
      throw err;
    }

    const shouldRunOcr = Boolean(aiClient && typeof aiClient.isEnabled === 'function' && aiClient.isEnabled());
    let ocrRecord = null;
    let autoFillResult = null;
    let ocrOutcome = 'skipped';
    let securityWarningsCount = 0;

    if (shouldRunOcr) {
      if (typeof Document.findOneAndUpdate === 'function') {
        await Document.findOneAndUpdate(
          {
            _id: doc._id,
            organizationId: data.organizationId,
            processingStatus: { $nin: ['completed', 'rejected'] },
          },
          { $set: { processingStatus: 'processing' } },
        );
      }

      await reportProgress(45, 'running_ocr', 'Running Document OCR, layout & entity extraction...');
      try {
        const readStream = await activeStorage.getReadStream(doc.storageKey);
        const fileBuffer = await readStreamToBuffer(readStream, maxOcrBytes);
        let validatedOcr = null;
        let extractedEntities = null;

        if (typeof aiClient.extractDocumentOcrAndEntities === 'function') {
          const combined = await aiClient.extractDocumentOcrAndEntities({
            buffer: fileBuffer,
            fileName: doc.originalFileName || 'document',
            mimeType: doc.mimeType || 'application/octet-stream',
            documentType: doc.documentType || 'invoice',
            correlationId: data.correlationId || '',
          });
          validatedOcr = combined.ocr;
          extractedEntities = combined.entities;
        } else {
          validatedOcr = await aiClient.extractDocumentOcr({
            buffer: fileBuffer,
            fileName: doc.originalFileName || 'document',
            mimeType: doc.mimeType || 'application/octet-stream',
            correlationId: data.correlationId || '',
          });
        }

        ocrRecord = compactOcrForStorage(validatedOcr, new Date());
        securityWarningsCount = ocrRecord.securityFlags.filter((f) => f.severity === 'warning').length;
        ocrOutcome = ocrRecord.needsReview || securityWarningsCount > 0 ? 'needs_review' : 'completed';

        // Never overwrite manual reviewer edits when auto-filling structured extraction fields
        const hasManualEdits = doc.extraction?.source === 'manual';
        if (extractedEntities && !hasManualEdits) {
          await reportProgress(70, 'matching_catalog', 'Matching supplier & product SKUs against catalog...');
          try {
            const orgDoc =
              typeof catalogModels?.Organization?.findById === 'function'
                ? await catalogModels.Organization.findById(data.organizationId)
                    .select('defaultCurrency')
                    .lean()
                : null;
            autoFillResult = await resolveDocumentEntitiesFromCatalog({
              organizationId: data.organizationId,
              entities: extractedEntities,
              ocrRawText: ocrRecord.rawText || '',
              documentType: doc.documentType || 'invoice',
              defaultCurrency: orgDoc?.defaultCurrency || 'INR',
              models: catalogModels || {},
              aiClient,
              sourceDocumentId: doc._id,
              correlationId: data.correlationId || '',
              logger,
            });
          } catch (resolveErr) {
            logger?.warn(
              {
                documentId: String(doc._id),
                message: resolveErr?.message,
                correlationId: data.correlationId || '',
              },
              'Catalog entity resolution failed; preserving OCR output',
            );
          }
        }
      } catch (err) {
        const code = err?.code || 'AI_UNAVAILABLE';
        const isUnavailable =
          code === 'AI_UNAVAILABLE' || code === 'AI_TIMEOUT' || code === 'AI_CIRCUIT_OPEN';
        const safeReason = isUnavailable
          ? 'Automated OCR service is temporarily unavailable. Manual review is ready now.'
          : `Automated OCR could not parse this document (${code}). Manual review is ready now.`;

        logger?.warn(
          {
            documentId: String(doc._id),
            errorCode: code,
            message: err?.message,
            correlationId: data.correlationId || '',
          },
          'Document OCR fell back to manual review',
        );

        ocrRecord = buildOcrFailureRecord({
          code,
          message: safeReason,
          status: isUnavailable ? 'unavailable' : 'failed',
        });
        ocrOutcome = isUnavailable ? 'unavailable' : 'failed';
      }
    }

    await reportProgress(80, 'checking_duplicates', 'Checking SHA-256 duplicate hash...');
    const existingDuplicate = await Document.findOne({
      organizationId: data.organizationId,
      fileHash: stat.sha256,
      _id: { $ne: doc._id },
    }).lean();

    const updateSet = {
      fileSize: stat.size,
      fileHash: stat.sha256,
      isDuplicate: Boolean(existingDuplicate),
      duplicateOfDocumentId: existingDuplicate ? existingDuplicate._id : null,
      processingStatus: 'awaiting_review',
      ...(ocrRecord ? { ocr: ocrRecord } : {}),
      ...(autoFillResult
        ? {
            extraction: autoFillResult.extraction,
            ...(autoFillResult.supplierId ? { supplierId: autoFillResult.supplierId } : {}),
          }
        : {}),
    };

    const updated = typeof Document.findOneAndUpdate === 'function'
      ? await Document.findOneAndUpdate(
          {
            _id: doc._id,
            organizationId: data.organizationId,
            processingStatus: { $nin: ['completed', 'rejected'] },
          },
          { $set: updateSet },
          { new: true },
        )
      : (() => {
          Object.assign(doc, updateSet);
          return doc.save().then(() => doc);
        })();

    if (!updated) {
      return {
        status: 'cancelled',
        progress: 100,
        stage: 'already_finalized',
        safeMessage: 'Document was finalized while verification was running.',
      };
    }

    if (shouldRunOcr && typeof createNotification === 'function') {
      const hasWarning = securityWarningsCount > 0 || updated.isDuplicate || ocrRecord?.needsReview;
      const docName = doc.originalFileName || 'Uploaded document';
      let title = `Document OCR Ready for Review: ${docName}`;
      let message = `OCR extracted ${ocrRecord?.tables?.length || 0} table(s) and ${ocrRecord?.keyValuePairs?.length || 0} key-value pair(s) at ${Math.round((ocrRecord?.avgConfidence || 0) * 100)}% avg confidence.`;

      if (securityWarningsCount > 0) {
        title = `Security Warning Flagged in Document: ${docName}`;
        message = `Detected ${securityWarningsCount} suspicious text flag(s) (treated strictly as untrusted data). Review carefully before approving.`;
      } else if (updated.isDuplicate) {
        title = `Duplicate Document Flagged: ${docName}`;
        message = 'A document with the identical SHA-256 hash already exists in your organization.';
      } else if (ocrOutcome === 'unavailable' || ocrOutcome === 'failed') {
        title = `Document Ready for Manual Review: ${docName}`;
        message = ocrRecord?.errorMessage || 'Automated OCR unavailable; manual review is ready now.';
      } else if (ocrRecord?.needsReview) {
        title = `Low-Confidence OCR Needs Review: ${docName}`;
        message = `Avg confidence ${Math.round((ocrRecord.avgConfidence || 0) * 100)}%. Verify extracted text before approving.`;
      }

      await createNotification({
        organizationId: data.organizationId,
        type: 'document_review_needed',
        severity: hasWarning ? 'warning' : 'info',
        title,
        message,
        link: '/documents',
        dedupeKey: `doc_review:${doc._id}`,
      }).catch((err) => {
        logger?.warn({ documentId: String(doc._id), message: err?.message }, 'Failed to emit OCR review notification');
      });
    }

    if (shouldRunOcr) {
      const pct = ocrRecord?.avgConfidence != null ? `${Math.round(ocrRecord.avgConfidence * 100)}%` : 'n/a';
      const stage =
        ocrOutcome === 'unavailable'
          ? 'ocr_unavailable_awaiting_review'
          : ocrOutcome === 'failed'
            ? 'ocr_failed_awaiting_review'
            : 'ocr_completed_awaiting_review';
      const matchSummary = autoFillResult?.stats
        ? ` Auto-filled ${autoFillResult.stats.lineItemsMatched}/${autoFillResult.stats.lineItemsTotal} SKU match(es)` +
          `${autoFillResult.stats.supplierMatched ? ` + supplier (${autoFillResult.stats.supplierMatchedBy})` : ''}.`
        : '';
      const safeMessage =
        ocrOutcome === 'unavailable'
          ? 'Automated OCR service unavailable; document verified and ready for manual review.'
          : ocrOutcome === 'failed'
            ? `Automated OCR could not parse file (${ocrRecord?.errorCode}); manual review is ready now.`
            : securityWarningsCount > 0
              ? `OCR complete (${pct} conf, ${securityWarningsCount} security warning(s) flagged).${matchSummary} Review untrusted text before approving.`
              : updated.isDuplicate
                ? `OCR complete (${pct} conf), duplicate SHA-256 hash flagged.${matchSummary} Review carefully before approving.`
                : `OCR & entity extraction complete (${ocrRecord.pageCount} page(s), ${ocrRecord.tables.length} table(s), ${pct} avg confidence).${matchSummary} Ready for review.`;

      return { status: 'awaiting_review', progress: 100, stage, safeMessage };
    }

    return {
      status: 'awaiting_review',
      progress: 100,
      stage: 'awaiting_manual_review',
      safeMessage: updated.isDuplicate
        ? 'Duplicate SHA-256 hash flagged by worker. Review manually before approving.'
        : 'File verified in storage by BullMQ worker. Automated OCR/NLP runs once Phase C Python AI services are enabled; manual review is ready now.',
    };
  };
}
