import { createConsoleProvider } from './providers/consoleProvider.js';
import { createSmtpProvider } from './providers/smtpProvider.js';
import { renderEmailTemplate } from './templates.js';

/**
 * Selects the active email driver cleanly from environment settings.
 * Auto-selects `smtp` whenever `SMTP_HOST` is provided and `EMAIL_DRIVER` is unset.
 */
export function resolveEmailDriver(config = {}) {
  if (config.EMAIL_DRIVER === 'smtp' || config.EMAIL_DRIVER === 'console') {
    return config.EMAIL_DRIVER;
  }
  if (config.SMTP_HOST) return 'smtp';
  if (config.NODE_ENV === 'production') {
    throw new Error('SMTP_HOST must be configured in production (or set EMAIL_DRIVER=console explicitly)');
  }
  return 'console';
}

/**
 * Builds the unified email delivery service used by BullMQ workers and health checks.
 * Wraps the selected provider (`console` or `smtp`) with recipient validation and template rendering.
 * @param {object} [options]
 * @param {'console'|'smtp'} [options.driver='console']
 * @param {string} [options.fromAddress]
 * @param {object} [options.smtpConfig]
 * @param {object|null} [options.logger]
 * @param {object|null} [options.customTransporter] - Optional Nodemailer transporter seam for tests.
 */
export function createEmailService({
  driver = 'console',
  fromAddress = 'SupplySense <noreply@supplysense.local>',
  smtpConfig = {},
  logger = null,
  customTransporter = null,
} = {}) {
  const provider =
    driver === 'smtp'
      ? createSmtpProvider({ ...smtpConfig, fromAddress, logger, customTransporter })
      : createConsoleProvider({ fromAddress, logger });

  return {
    driver: provider.driver,
    fromAddress,
    async sendEmail({ to, subject, text, html, replyTo }) {
      if (!to || typeof to !== 'string' || !to.includes('@')) {
        const err = new Error('Invalid recipient email address');
        err.code = 'INVALID_EMAIL_RECIPIENT';
        throw err;
      }
      return provider.send({ to: to.trim(), subject, text, html, replyTo });
    },
    async sendTemplateEmail({ to, template, data = {}, replyTo }) {
      const rendered = renderEmailTemplate(template, data);
      return this.sendEmail({ to, ...rendered, replyTo });
    },
    verify: () => provider.verify(),
    close: () => provider.close(),
  };
}
