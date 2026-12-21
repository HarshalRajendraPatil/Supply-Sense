import crypto from 'node:crypto';

function redactSecrets(text = '') {
  return String(text)
    .replace(/([?&]token=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(Temporary password:\s*)[^\s]+/gi, '$1[redacted]');
}

/**
 * Safe development email provider that logs outbound emails without connecting to SMTP.
 */
export function createConsoleProvider({ logger = null, fromAddress = 'SupplySense <noreply@supplysense.local>' } = {}) {
  return {
    driver: 'console',
    async send({ to, subject, text }) {
      const messageId = `console-${crypto.randomUUID()}`;
      const safePreview = redactSecrets(text);
      if (logger) {
        logger.info({ driver: 'console', messageId, from: fromAddress, to, subject, preview: safePreview }, 'Email delivered (console dev mode)');
      } else {
        console.log(`\n[EMAIL:console] To: ${to}\nFrom: ${fromAddress}\nSubject: ${subject}\n${safePreview}\n`);
      }
      return { driver: 'console', messageId, accepted: [to], rejected: [] };
    },
    async verify() {
      return { ok: true, driver: 'console' };
    },
    async close() {},
  };
}
