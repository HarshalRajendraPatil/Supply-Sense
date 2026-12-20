/**
 * Operational MERN handlers for asynchronous notifications and bulk import scaffolding.
 */
export function createNotificationsProcessor({ createNotification }) {
  return async function handleNotifications({ data, reportProgress }) {
    await reportProgress(30, 'preparing_notification', 'Preparing notification delivery...');
    if (!data.title || !data.message || !data.type) {
      const err = new Error('Notification job requires type, title, and message');
      err.code = 'INVALID_NOTIFICATION_PAYLOAD';
      throw err;
    }

    await createNotification({
      organizationId: data.organizationId,
      userId: data.recipientUserId || null,
      type: data.type,
      severity: data.severity || 'info',
      title: data.title,
      message: data.message,
      link: data.link || '',
      dedupeKey: data.dedupeKey || undefined,
    });

    return {
      status: 'completed',
      progress: 100,
      stage: 'in_app_delivered',
      safeMessage: 'In-app notification delivered by BullMQ worker (SMTP/email channel arrives in next Phase B step).',
    };
  };
}

export function createDataImportProcessor() {
  return async function handleDataImport({ data, reportProgress }) {
    await reportProgress(50, 'validating_import_job', 'Validating queued import metadata...');
    return {
      status: 'awaiting_review',
      progress: 100,
      stage: 'staged_import_ready',
      safeMessage: `Import request (${data.mode || 'inventory'}) acknowledged by BullMQ worker. Heavy async file imports will stream from S3/MinIO once object storage is upgraded.`,
    };
  };
}
