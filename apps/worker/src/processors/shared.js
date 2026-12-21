function sanitizeFailureMessage(err) {
  const raw = err?.safeMessage || err?.message || 'Unexpected worker failure';
  return String(raw)
    .replace(/rediss?:\/\/[^\s]+/gi, '[redacted]')
    .replace(/mongodb(\+srv)?:\/\/[^\s]+/gi, '[redacted]')
    .slice(0, 400);
}

/**
 * Shared BullMQ job lifecycle wrapper used by all 11 worker processors.
 * Keeps MongoDB ProcessingJob progress, attempts, safe errors, and dead-letter
 * audit logs consistent without exposing Redis internals or stack traces.
 */
export async function runJobLifecycle({
  bullmqJob,
  ProcessingJob,
  recordAuditLog,
  onJobUpdate = null,
  logger,
  handler,
}) {
  const data = bullmqJob?.data || {};
  const organizationId = data.organizationId;
  const processingJobId = data.processingJobId || null;
  const attemptNumber = Number(bullmqJob?.attemptsMade || 0) + 1;
  const maxAttempts = Number(bullmqJob?.opts?.attempts || 1);

  const notify = async (doc) => {
    if (!doc || !onJobUpdate) return;
    try {
      await onJobUpdate(organizationId, doc);
    } catch {}
  };

  const jobDoc = processingJobId && organizationId
    ? await ProcessingJob.findOne({ _id: processingJobId, organizationId })
    : null;

  if (jobDoc) {
    if (jobDoc.status === 'cancelled' || jobDoc.status === 'completed') {
      logger?.info({ processingJobId, queue: bullmqJob?.queueName, status: jobDoc.status }, 'Skipping finalized job');
      return { skipped: true, reason: jobDoc.status };
    }
    jobDoc.status = 'running';
    jobDoc.attemptCount = Math.max(Number(jobDoc.attemptCount || 0), attemptNumber);
    jobDoc.bullmqJobId = bullmqJob?.id ? String(bullmqJob.id) : jobDoc.bullmqJobId;
    jobDoc.startedAt = jobDoc.startedAt || new Date();
    jobDoc.errorCode = null;
    await jobDoc.save();
    await notify(jobDoc);
  }

  async function reportProgress(progress, stage, safeMessage) {
    const bounded = Math.max(0, Math.min(100, Math.round(Number(progress || 0))));
    if (typeof bullmqJob?.updateProgress === 'function') {
      await bullmqJob.updateProgress(bounded);
    }
    if (jobDoc) {
      jobDoc.progress = bounded;
      if (stage) jobDoc.stage = stage;
      if (safeMessage) jobDoc.safeMessage = safeMessage;
      await jobDoc.save();
      await notify(jobDoc);
    }
  }

  try {
    const result = (await handler({ data, bullmqJob, jobDoc, reportProgress })) || {};
    const finalStatus = result.status || 'completed';
    const finalProgress = result.progress ?? 100;

    if (jobDoc) {
      jobDoc.status = finalStatus;
      jobDoc.progress = finalProgress;
      jobDoc.stage = result.stage || finalStatus;
      if (result.safeMessage) jobDoc.safeMessage = result.safeMessage;
      jobDoc.errorCode = null;
      if (finalStatus === 'completed' || finalStatus === 'cancelled') {
        jobDoc.completedAt = new Date();
      }
      await jobDoc.save();
      await notify(jobDoc);
    }

    if (typeof bullmqJob?.updateProgress === 'function') {
      await bullmqJob.updateProgress(finalProgress);
    }

    logger?.info(
      {
        queue: bullmqJob?.queueName,
        jobId: bullmqJob?.id,
        processingJobId,
        finalStatus,
        stage: result.stage || finalStatus,
      },
      'Worker job finished',
    );
    return result;
  } catch (err) {
    const safeMessage = sanitizeFailureMessage(err);
    const errorCode = err?.code || 'WORKER_JOB_FAILED';
    const isFinalAttempt = attemptNumber >= maxAttempts;

    if (jobDoc) {
      jobDoc.status = isFinalAttempt ? 'failed' : 'queued';
      jobDoc.stage = isFinalAttempt ? 'failed' : 'retrying';
      jobDoc.errorCode = isFinalAttempt ? errorCode : null;
      jobDoc.safeMessage = isFinalAttempt
        ? safeMessage
        : `Temporary failure on attempt ${attemptNumber}/${maxAttempts}. Retrying automatically.`;
      if (isFinalAttempt) jobDoc.completedAt = new Date();
      await jobDoc.save();
      await notify(jobDoc);
    }

    if (isFinalAttempt && recordAuditLog && organizationId) {
      await recordAuditLog({
        organizationId,
        userId: data.requestedByUserId || null,
        entityType: 'processing_job',
        entityId: processingJobId || String(bullmqJob?.id || 'unknown'),
        action: 'job_failed_dead_letter',
        afterState: {
          queue: bullmqJob?.queueName,
          errorCode,
          attempts: attemptNumber,
        },
        correlationId: data.correlationId || '',
      }).catch(() => {});
    }

    logger?.error(
      {
        queue: bullmqJob?.queueName,
        jobId: bullmqJob?.id,
        processingJobId,
        attemptNumber,
        maxAttempts,
        isFinalAttempt,
        errorCode,
        safeMessage,
      },
      'Worker job execution error',
    );

    throw err;
  }
}
