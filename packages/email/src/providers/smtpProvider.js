import nodemailer from 'nodemailer';

/** Truncates SMTP error messages to keep logs and job error fields compact and readable. */
function sanitizeSmtpError(err) {
  return String(err?.message || 'SMTP delivery failed').slice(0, 300);
}

/**
 * Pluggable SMTP email provider powered by Nodemailer.
 * Supports Gmail App Passwords, Mailtrap, Brevo, Resend SMTP, SendGrid, and self-hosted relays.
 */
export function createSmtpProvider({
  host,
  port = 587,
  secure,
  user,
  pass,
  fromAddress = 'SupplySense <noreply@supplysense.local>',
  logger = null,
  customTransporter = null,
} = {}) {
  if (!customTransporter && !host) {
    throw new Error('SMTP_HOST is required when EMAIL_DRIVER=smtp');
  }

  const resolvedPort = Number(port || 587);
  // Default to implicit TLS only on port 465 when `secure` is not explicitly configured.
  const resolvedSecure = typeof secure === 'boolean' ? secure : resolvedPort === 465;

  const transporter =
    customTransporter ||
    nodemailer.createTransport({
      host,
      port: resolvedPort,
      secure: resolvedSecure,
      ...(user ? { auth: { user, pass: pass || '' } } : {}),
    });

  return {
    driver: 'smtp',
    async send({ to, subject, text, html, replyTo }) {
      try {
        const info = await transporter.sendMail({
          from: fromAddress,
          to,
          subject,
          text,
          html,
          ...(replyTo ? { replyTo } : {}),
        });
        logger?.info(
          { driver: 'smtp', host, messageId: info?.messageId, acceptedCount: info?.accepted?.length ?? 0 },
          'Email delivered via SMTP',
        );
        return {
          driver: 'smtp',
          messageId: info?.messageId || null,
          accepted: info?.accepted || [],
          rejected: info?.rejected || [],
        };
      } catch (err) {
        const wrapped = new Error(`SMTP send failed: ${sanitizeSmtpError(err)}`);
        wrapped.code = err?.code || 'SMTP_SEND_FAILED';
        throw wrapped;
      }
    },
    async verify() {
      if (typeof transporter.verify !== 'function') return { ok: true, driver: 'smtp' };
      await transporter.verify();
      return { ok: true, driver: 'smtp', host, port: resolvedPort, secure: resolvedSecure };
    },
    async close() {
      if (typeof transporter.close === 'function') transporter.close();
    },
  };
}
