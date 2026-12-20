const NOTIFICATION_TYPE_TO_PREF = Object.freeze({
  low_stock: 'lowStock',
  critical_stock: 'lowStock',
  out_of_stock: 'lowStock',
  overstock: 'lowStock',
  price_anomaly: 'priceAnomaly',
  supplier_risk: 'supplierRisk',
  document_failed: 'documentEvents',
  document_review_needed: 'documentEvents',
  recommendation_pending: 'recommendations',
});

const CATEGORY_LABELS = Object.freeze({
  low_stock: 'Low Stock Alert',
  critical_stock: 'Critical Stock Alert',
  out_of_stock: 'Out of Stock Alert',
  overstock: 'Overstock Notice',
  price_anomaly: 'Price Anomaly',
  supplier_risk: 'Supplier Delivery Risk',
  document_failed: 'Document Processing Failed',
  document_review_needed: 'Document Review Needed',
  recommendation_pending: 'Pending Recommendation',
  system: 'System Alert',
});

function buildActionUrl(frontendOrigin, link) {
  if (!link) return '';
  if (/^https?:\/\//i.test(link)) return link;
  const base = String(frontendOrigin || 'http://localhost:5173').split(',')[0].trim().replace(/\/$/, '');
  return `${base}${link.startsWith('/') ? link : `/${link}`}`;
}

/**
 * Resolves active organization members opted into email notifications for `notificationType`.
 */
async function resolveOptedInEmailRecipients({
  OrganizationMember,
  organizationId,
  notificationType,
  recipientUserId = null,
}) {
  if (!OrganizationMember || !organizationId) return [];

  const filter = { organizationId, status: 'active' };
  if (recipientUserId) filter.userId = recipientUserId;

  const members = await OrganizationMember.find(filter)
    .populate('userId', 'name email status notificationPreferences')
    .lean();

  const prefKey = NOTIFICATION_TYPE_TO_PREF[notificationType] || null;
  const seen = new Set();
  const recipients = [];

  for (const m of members) {
    const user = m.userId;
    if (!user || user.status !== 'active' || !user.email) continue;
    const email = String(user.email).trim().toLowerCase();
    if (seen.has(email)) continue;

    const prefs = user.notificationPreferences || {};
    if (prefs.email !== true) continue;
    if (prefKey && prefs[prefKey] === false) continue;

    seen.add(email);
    recipients.push({ email, name: user.name || 'there' });
  }

  return recipients;
}

/**
 * Operational MERN handlers for asynchronous notifications/emails and bulk import scaffolding.
 * Supports:
 *   1. Direct transactional emails (`password_reset`, `org_invite`)
 *   2. In-app notifications + preference-respecting email fan-out (`alert` / default)
 */
export function createNotificationsProcessor({
  createNotification,
  emailService = null,
  OrganizationMember = null,
  Organization = null,
  frontendOrigin = 'http://localhost:5173',
  logger = null,
}) {
  return async function handleNotifications({ data, reportProgress }) {
    const template = data.emailTemplate || null;

    // 1. Direct transactional security/invite emails (always delivered regardless of alert prefs)
    if (template === 'password_reset' || template === 'org_invite') {
      if (!data.to || !emailService) {
        const err = new Error(`Transactional email job (${template}) requires recipient email and configured emailService`);
        err.code = 'INVALID_EMAIL_JOB';
        throw err;
      }

      await reportProgress(40, 'sending_email', `Sending ${template.replaceAll('_', ' ')} email via ${emailService.driver}...`);
      const delivery = await emailService.sendTemplateEmail({
        to: data.to,
        template,
        data: data.templateData || {},
      });

      return {
        status: 'completed',
        progress: 100,
        stage: `email_sent_${delivery.driver}`,
        safeMessage: `Transactional email (${template.replaceAll('_', ' ')}) delivered via ${delivery.driver}.`,
      };
    }

    // 2. Operational notification (optional in-app write + preference-gated email fan-out)
    if (!data.title || !data.message || !data.type) {
      const err = new Error('Notification job requires type, title, and message');
      err.code = 'INVALID_NOTIFICATION_PAYLOAD';
      throw err;
    }

    await reportProgress(25, 'preparing_notification', 'Preparing notification delivery...');

    if (data.createInApp !== false && createNotification) {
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
    }

    if (!emailService) {
      return {
        status: 'completed',
        progress: 100,
        stage: 'in_app_delivered',
        safeMessage: 'In-app notification delivered by BullMQ worker.',
      };
    }

    await reportProgress(60, 'resolving_recipients', 'Checking member email notification preferences...');
    const [recipients, org] = await Promise.all([
      resolveOptedInEmailRecipients({
        OrganizationMember,
        organizationId: data.organizationId,
        notificationType: data.type,
        recipientUserId: data.recipientUserId || null,
      }),
      Organization ? Organization.findById(data.organizationId).select('name').lean() : null,
    ]);

    if (recipients.length === 0) {
      return {
        status: 'completed',
        progress: 100,
        stage: data.createInApp === false ? 'no_email_recipients' : 'in_app_delivered',
        safeMessage: 'Processed notification (no members currently opted in for email alerts on this category).',
      };
    }

    const actionUrl = buildActionUrl(frontendOrigin, data.link);
    const categoryLabel = CATEGORY_LABELS[data.type] || 'Operational Alert';
    let sentCount = 0;
    let failedCount = 0;

    for (const recipient of recipients) {
      try {
        await emailService.sendTemplateEmail({
          to: recipient.email,
          template: 'alert',
          data: {
            title: data.title,
            message: data.message,
            severity: data.severity || 'warning',
            organizationName: org?.name || 'SupplySense',
            actionUrl,
            categoryLabel,
          },
        });
        sentCount += 1;
      } catch (err) {
        failedCount += 1;
        logger?.warn(
          { type: data.type, recipient: recipient.email, code: err?.code, message: err?.message },
          'Failed sending alert email to recipient',
        );
      }
    }

    if (sentCount === 0 && failedCount > 0) {
      const err = new Error(`All ${failedCount} alert email deliveries failed`);
      err.code = 'EMAIL_FANOUT_FAILED';
      throw err;
    }

    return {
      status: 'completed',
      progress: 100,
      stage: `email_sent_${emailService.driver}`,
      safeMessage: `Delivered ${sentCount}/${recipients.length} alert email(s) via ${emailService.driver}${failedCount ? ` (${failedCount} failed)` : ''}.`,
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
