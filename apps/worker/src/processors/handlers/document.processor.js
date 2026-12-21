/**
 * Document-processing BullMQ handler.
 * Verifies the stored file exists, refreshes SHA-256 duplicate metadata if needed,
 * and marks the document ready for human review (OCR/NLP plugs in during Phase C).
 */
export function createDocumentProcessor({ Document, storage, getStorageForDriver = null }) {
  return async function handleDocumentProcessing({ data, reportProgress }) {
    const documentId = data.documentId || data.aggregateId;
    if (!documentId || !data.organizationId) {
      const err = new Error('Missing documentId or organizationId in document-processing job payload');
      err.code = 'INVALID_JOB_PAYLOAD';
      throw err;
    }

    await reportProgress(25, 'verifying_file', 'Verifying uploaded file in storage...');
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

    await reportProgress(70, 'checking_duplicates', 'Checking SHA-256 duplicate hash...');
    const existingDuplicate = await Document.findOne({
      organizationId: data.organizationId,
      fileHash: stat.sha256,
      _id: { $ne: doc._id },
    }).lean();

    const updated = typeof Document.findOneAndUpdate === 'function'
      ? await Document.findOneAndUpdate(
          {
            _id: doc._id,
            organizationId: data.organizationId,
            processingStatus: { $nin: ['completed', 'rejected'] },
          },
          {
            $set: {
              fileSize: stat.size,
              fileHash: stat.sha256,
              isDuplicate: Boolean(existingDuplicate),
              duplicateOfDocumentId: existingDuplicate ? existingDuplicate._id : null,
              processingStatus: 'awaiting_review',
            },
          },
          { new: true },
        )
      : (() => {
          doc.fileSize = stat.size;
          doc.fileHash = stat.sha256;
          doc.isDuplicate = Boolean(existingDuplicate);
          doc.duplicateOfDocumentId = existingDuplicate ? existingDuplicate._id : null;
          doc.processingStatus = 'awaiting_review';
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
