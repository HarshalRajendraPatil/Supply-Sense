import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {
  createEmailService,
  escapeHtml,
  renderEmailTemplate,
  resolveEmailDriver,
} from '../src/index.js';

test('escapeHtml neutralizes HTML/XSS characters and resolveEmailDriver detects smtp vs console', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(resolveEmailDriver({}), 'console');
  assert.equal(resolveEmailDriver({ SMTP_HOST: 'smtp.mailtrap.io' }), 'smtp');
  assert.equal(resolveEmailDriver({ EMAIL_DRIVER: 'console', SMTP_HOST: 'smtp.mailtrap.io' }), 'console');
  assert.equal(resolveEmailDriver({ EMAIL_DRIVER: 'smtp' }), 'smtp');
  assert.throws(() => resolveEmailDriver({ NODE_ENV: 'production' }), /SMTP_HOST/);
});

test('renders password_reset, org_invite, and alert templates safely (text + HTML)', () => {
  const reset = renderEmailTemplate('password_reset', {
    name: 'Aarav <Admin>',
    resetUrl: 'http://localhost:5173/reset-password?token=abc123',
    expiresMinutes: 60,
  });
  assert.match(reset.subject, /Reset your SupplySense password/);
  assert.match(reset.text, /abc123/);
  assert.ok(!reset.html.includes('<Admin>'));
  assert.ok(reset.html.includes('&lt;Admin&gt;'));

  const inviteNew = renderEmailTemplate('org_invite', {
    recipientName: 'Maya',
    organizationName: 'Meridian Industrial',
    inviterName: 'Aarav',
    role: 'procurement_manager',
    loginUrl: 'http://localhost:5173/login',
    temporaryPassword: 'Temp!Password12',
  });
  assert.match(inviteNew.subject, /Meridian Industrial/);
  assert.match(inviteNew.text, /Temp!Password12/);
  assert.match(inviteNew.html, /procurement manager/);

  const inviteExisting = renderEmailTemplate('org_invite', {
    recipientName: 'Maya',
    organizationName: 'Meridian Industrial',
    inviterName: 'Aarav',
    role: 'viewer',
    loginUrl: 'http://localhost:5173/login',
  });
  assert.match(inviteExisting.text, /existing SupplySense account/);

  const alert = renderEmailTemplate('alert', {
    title: 'CRITICAL STOCK: SEN-01',
    message: 'Position dropped to 5.',
    severity: 'critical',
    organizationName: 'Meridian Industrial',
    actionUrl: 'http://localhost:5173/inventory?sku=SEN-01',
    categoryLabel: 'Critical Stock Alert',
  });
  assert.match(alert.subject, /\[CRITICAL\]/);
  assert.match(alert.html, /Critical Stock Alert/);

  assert.throws(() => renderEmailTemplate('nonexistent', {}), /Unknown email template/);
});

test('console provider delivers safely and rejects invalid recipient addresses', async () => {
  const logs = [];
  const svc = createEmailService({
    driver: 'console',
    logger: { info: (obj) => logs.push(obj) },
  });
  const res = await svc.sendTemplateEmail({
    to: 'ops@example.com',
    template: 'password_reset',
    data: { name: 'Ops', resetUrl: 'http://localhost:5173/reset-password?token=t1' },
  });
  assert.equal(res.driver, 'console');
  assert.deepEqual(res.accepted, ['ops@example.com']);
  assert.equal(logs.length, 1);
  assert.equal((await svc.verify()).ok, true);

  await assert.rejects(
    svc.sendEmail({ to: 'not-an-email', subject: 'x', text: 'y' }),
    /Invalid recipient/,
  );
});

test('smtp provider works against mock transport AND real local SMTP protocol socket', async () => {
  // 1. Mock transporter check (verify, send, close, sanitized errors)
  const sent = [];
  let closed = false;
  const mockSvc = createEmailService({
    driver: 'smtp',
    fromAddress: 'SupplySense <no-reply@test.local>',
    smtpConfig: { host: 'mock.smtp.local', port: 587 },
    customTransporter: {
      async sendMail(msg) {
        sent.push(msg);
        return { messageId: '<msg-1@test.local>', accepted: [msg.to], rejected: [] };
      },
      async verify() { return true; },
      close() { closed = true; },
    },
  });

  assert.equal((await mockSvc.verify()).ok, true);
  const res = await mockSvc.sendTemplateEmail({
    to: 'buyer@example.com',
    template: 'alert',
    data: { title: 'Late PO', message: '3 days late', severity: 'warning', organizationName: 'Acme' },
  });
  assert.equal(res.driver, 'smtp');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].from, 'SupplySense <no-reply@test.local>');
  await mockSvc.close();
  assert.equal(closed, true);

  // 2. Real TCP SMTP wire-protocol handshake test via in-process minimal SMTP server!
  const receivedData = [];
  const smtpServer = net.createServer((socket) => {
    let inData = false;
    let buf = '';
    socket.write('220 localhost ESMTP Mock\r\n');
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (inData) {
        if (buf.includes('\r\n.\r\n')) {
          receivedData.push(buf);
          inData = false;
          buf = '';
          socket.write('250 2.0.0 Ok: queued\r\n');
        }
        return;
      }
      const lines = buf.split('\r\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) socket.write('250-localhost\r\n250 OK\r\n');
        else if (upper.startsWith('MAIL FROM')) socket.write('250 OK\r\n');
        else if (upper.startsWith('RCPT TO')) socket.write('250 OK\r\n');
        else if (upper === 'DATA') { inData = true; socket.write('354 End data with <CR><LF>.<CR><LF>\r\n'); }
        else if (upper === 'QUIT') { socket.write('221 Bye\r\n'); socket.end(); }
        else socket.write('250 OK\r\n');
      }
    });
  });

  await new Promise((resolve) => smtpServer.listen(0, '127.0.0.1', resolve));
  const port = smtpServer.address().port;
  const realSmtpSvc = createEmailService({
    driver: 'smtp',
    fromAddress: 'SupplySense <alerts@test.local>',
    smtpConfig: { host: '127.0.0.1', port, secure: false },
  });

  try {
    const wireRes = await realSmtpSvc.sendTemplateEmail({
      to: 'inbox@test.local',
      template: 'password_reset',
      data: { name: 'Harshal', resetUrl: 'http://localhost:5173/reset-password?token=wire-token' },
    });
    assert.equal(wireRes.driver, 'smtp');
    assert.ok(wireRes.accepted.includes('inbox@test.local'));
    assert.ok(receivedData.join('').includes('wire-token'));
  } finally {
    await realSmtpSvc.close();
    await new Promise((resolve) => smtpServer.close(resolve));
  }
});
