/**
 * Branded, XSS-safe HTML + plain-text email templates for SupplySense.
 * All dynamic strings are HTML-escaped before interpolation.
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Allows only `http:`/`https:` CTA links so `javascript:` or malformed URLs are never rendered.
 * @param {string} url
 * @returns {string}
 */
function sanitizeUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.toString();
  } catch {}
  return '';
}

/**
 * Wraps email body HTML inside a shared, inline-styled SupplySense layout table
 * (table layout ensures consistent rendering across email clients).
 */
function wrapEmailLayout({ title, preheader = '', bodyHtml, ctaLabel, ctaUrl, footerNote }) {
  const safeUrl = sanitizeUrl(ctaUrl);
  const ctaBlock =
    ctaLabel && safeUrl
      ? `<p style="margin:24px 0;">
          <a href="${escapeHtml(safeUrl)}"
             style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:8px;">
            ${escapeHtml(ctaLabel)}
          </a>
        </p>
        <p style="margin:0 0 16px;font-size:12px;color:#64748b;word-break:break-all;">
          If the button does not work, copy and open this link: <a href="${escapeHtml(safeUrl)}" style="color:#0f766e;">${escapeHtml(safeUrl)}</a>
        </p>`
      : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f3f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</span>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="padding:20px 28px;background:#0f172a;color:#ffffff;">
                <strong style="font-size:16px;letter-spacing:-0.01em;">SupplySense</strong>
                <span style="font-size:12px;color:#94a3b8;margin-left:8px;">Procurement Intelligence</span>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;font-size:14px;line-height:1.6;color:#1e293b;">
                <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#0f172a;">${escapeHtml(title)}</h1>
                ${bodyHtml}
                ${ctaBlock}
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
                ${escapeHtml(footerNote || 'You received this message from SupplySense. Manage email alert preferences under Settings → Account.')}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/** Builds the password-reset email with plain-text fallback and expiring link CTA. */
export function buildPasswordResetEmail({ name = 'there', resetUrl, expiresMinutes = 60 }) {
  const safeName = escapeHtml(name);
  const subject = 'Reset your SupplySense password';
  const text = [
    `Hi ${name},`,
    '',
    'We received a request to reset your SupplySense password.',
    `Open this link within ${expiresMinutes} minutes to set a new password:`,
    resetUrl,
    '',
    'If you did not request this, you can safely ignore this email.',
  ].join('\n');

  const html = wrapEmailLayout({
    title: 'Reset your password',
    preheader: `Reset link valid for ${expiresMinutes} minutes`,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hi ${safeName},</p>
      <p style="margin:0 0 12px;">We received a request to reset your SupplySense password. This link expires in <strong>${escapeHtml(expiresMinutes)} minutes</strong>.</p>
      <p style="margin:0;">If you did not request a reset, you can safely ignore this email — your password will remain unchanged.</p>
    `,
    ctaLabel: 'Reset Password',
    ctaUrl: resetUrl,
    footerNote: 'For security reasons, never forward password reset links to anyone.',
  });

  return { subject, text, html };
}

/**
 * Builds the organization invitation email supporting three onboarding modes:
 * one-time password setup link (`setupUrl`), temporary password, or existing-account sign-in.
 */
export function buildOrgInviteEmail({
  recipientName = 'there',
  organizationName = 'your organization',
  inviterName = 'An administrator',
  role = 'viewer',
  loginUrl,
  setupUrl = null,
  temporaryPassword = null,
}) {
  const roleLabel = String(role || 'viewer').replaceAll('_', ' ');
  const subject = `You've been invited to ${organizationName} on SupplySense`;

  const tempBlockText = setupUrl
    ? `\nSet your password using this one-time link (expires in 24 hours):\n${setupUrl}\n`
    : temporaryPassword
      ? `\nTemporary password: ${temporaryPassword}\nPlease change it after signing in (Settings → Account).\n`
      : '\nSign in with your existing SupplySense account credentials to review and accept the invitation.\n';

  const tempBlockHtml = setupUrl
    ? `<p style="margin:0 0 12px;">Use the button below to set your password and activate your account (this one-time link expires in 24 hours).</p>`
    : temporaryPassword
      ? `<div style="margin:16px 0;padding:12px 16px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;">
         <div style="font-size:12px;color:#475569;margin-bottom:4px;">Temporary password (change after first login):</div>
         <code style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px;color:#0f172a;">${escapeHtml(temporaryPassword)}</code>
       </div>`
      : `<p style="margin:0 0 12px;">Sign in using your existing SupplySense account credentials to review and accept the invitation.</p>`;

  const ctaUrl = setupUrl || loginUrl;
  const ctaLabel = setupUrl ? 'Set Password & Join' : 'Open SupplySense';

  const text = [
    `Hi ${recipientName},`,
    '',
    `${inviterName} invited you to ${organizationName} on SupplySense with the role: ${roleLabel}.`,
    tempBlockText,
    setupUrl ? `Login page: ${loginUrl}` : `Sign in here: ${loginUrl}`,
  ].join('\n');

  const html = wrapEmailLayout({
    title: `Welcome to ${organizationName}`,
    preheader: `${inviterName} invited you as ${roleLabel}`,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hi ${escapeHtml(recipientName)},</p>
      <p style="margin:0 0 12px;"><strong>${escapeHtml(inviterName)}</strong> invited you to <strong>${escapeHtml(organizationName)}</strong> on SupplySense with the role <strong>${escapeHtml(roleLabel)}</strong>.</p>
      ${tempBlockHtml}
    `,
    ctaLabel,
    ctaUrl,
  });

  return { subject, text, html };
}

/** Builds an operational alert email color-coded by severity (`critical`, `warning`, or default teal). */
export function buildAlertEmail({
  title,
  message,
  severity = 'warning',
  organizationName = 'SupplySense',
  actionUrl = '',
  categoryLabel = 'Operational Alert',
}) {
  const sev = String(severity || 'warning').toLowerCase();
  const badgeColor = sev === 'critical' ? '#b91c1c' : sev === 'warning' ? '#b45309' : '#0f766e';
  const badgeBg = sev === 'critical' ? '#fef2f2' : sev === 'warning' ? '#fffbeb' : '#f0fdfa';
  const subject = `[${sev.toUpperCase()}] ${title} — ${organizationName}`;

  const text = [
    `[${sev.toUpperCase()} — ${categoryLabel}]`,
    title,
    '',
    message,
    ...(actionUrl ? ['', `Review in SupplySense: ${actionUrl}`] : []),
  ].join('\n');

  const html = wrapEmailLayout({
    title,
    preheader: `${categoryLabel}: ${message}`,
    bodyHtml: `
      <p style="margin:0 0 12px;">
        <span style="display:inline-block;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:600;text-transform:uppercase;background:${badgeBg};color:${badgeColor};">
          ${escapeHtml(sev)} · ${escapeHtml(categoryLabel)}
        </span>
      </p>
      <p style="margin:0 0 8px;">${escapeHtml(message)}</p>
      <p style="margin:0;font-size:12px;color:#64748b;">Organization: ${escapeHtml(organizationName)}</p>
    `,
    ctaLabel: actionUrl ? 'Review Alert' : '',
    ctaUrl: actionUrl,
  });

  return { subject, text, html };
}

const TEMPLATE_BUILDERS = Object.freeze({
  password_reset: buildPasswordResetEmail,
  org_invite: buildOrgInviteEmail,
  alert: buildAlertEmail,
});

/**
 * Renders a named email template (`password_reset`, `org_invite`, or `alert`) into `{ subject, text, html }`.
 */
export function renderEmailTemplate(templateName, data = {}) {
  const builder = TEMPLATE_BUILDERS[templateName];
  if (!builder) {
    throw new Error(`Unknown email template "${templateName}"`);
  }
  return builder(data);
}
