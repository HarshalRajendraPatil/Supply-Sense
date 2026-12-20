export { createEmailService, resolveEmailDriver } from './emailService.js';
export {
  buildAlertEmail,
  buildOrgInviteEmail,
  buildPasswordResetEmail,
  escapeHtml,
  renderEmailTemplate,
} from './templates.js';
export { createConsoleProvider } from './providers/consoleProvider.js';
export { createSmtpProvider } from './providers/smtpProvider.js';
