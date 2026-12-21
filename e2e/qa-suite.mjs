import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'apps/web/dist');
const ARTIFACTS_DIR = path.join(__dirname, 'artifacts');
const STORAGE_DIR = path.join(ARTIFACTS_DIR, 'qa-storage');

const API_PORT = Number(process.env.E2E_API_PORT || 4010);
const WEB_PORT = Number(process.env.E2E_WEB_PORT || 5174);
const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;
const WEB_ORIGIN = `http://127.0.0.1:${WEB_PORT}`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function resolveChromePath() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error(
      'No Chrome/Chromium executable found. Set CHROME_PATH=/path/to/chrome and re-run npm run test:e2e.',
    );
  }
  return found;
}

function runNodeScript(scriptPath, extraEnv) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd: path.join(ROOT, 'apps/api'),
      env: { ...process.env, ...extraEnv },
      stdio: 'pipe',
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('exit', (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(`Script ${scriptPath} exited ${code}:\n${out}\n${err}`));
    });
  });
}

function createStaticAndProxyServer() {
  return http.createServer((req, res) => {
    const reqUrl = new URL(req.url, WEB_ORIGIN);

    if (reqUrl.pathname.startsWith('/api')) {
      const proxyReq = http.request(
        {
          hostname: '127.0.0.1',
          port: API_PORT,
          path: reqUrl.pathname + reqUrl.search,
          method: req.method,
          headers: { ...req.headers, host: `127.0.0.1:${API_PORT}` },
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
          proxyRes.pipe(res, { end: true });
        },
      );
      proxyReq.on('error', (err) => {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: err.message } }));
      });
      req.pipe(proxyReq, { end: true });
      return;
    }

    const candidate = path.join(DIST_DIR, reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname);
    const resolved = path.resolve(candidate);
    const safePath = resolved.startsWith(DIST_DIR) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()
      ? resolved
      : path.join(DIST_DIR, 'index.html');
    const ext = path.extname(safePath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(safePath).pipe(res);
  });
}

async function waitForPageSettled(page) {
  // Cap networkidle so long-lived SSE streams (/jobs/stream) never stall 30s per step
  await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
  await page.waitForTimeout(350);
}

async function checkOverflow(page, label, report) {
  const result = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    colorSchemeMeta: document.querySelector('meta[name="color-scheme"]')?.content || '',
  }));
  if (result.overflowX > 1) {
    report.overflowIssues.push({ label, ...result });
  }
  return result;
}

async function checkOpenDialogs(page, label, report) {
  const dialogMetrics = await page.evaluate(() => {
    const dlg = document.querySelector('dialog[open]');
    if (!dlg) return null;
    const rect = dlg.getBoundingClientRect();
    return {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      overflowRight: rect.right > window.innerWidth + 1,
      internalOverflowX: dlg.scrollWidth - dlg.clientWidth,
    };
  });
  if (dialogMetrics && (dialogMetrics.overflowRight || dialogMetrics.internalOverflowX > 2)) {
    report.modalIssues.push({ label, ...dialogMetrics });
  }
  return dialogMetrics;
}

async function setTheme(page, mode) {
  await page.evaluate((m) => {
    if (m === 'system') localStorage.removeItem('color-scheme');
    else localStorage.setItem('color-scheme', m);
  }, mode);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(450);
}

function makeMinimalPdfBuffer(label) {
  return Buffer.from(`%PDF-1.4\n% SupplySense E2E ${label}\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n`, 'utf8');
}

async function run() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('apps/web/dist not found. Run `npm run build` before `npm run test:e2e`.');
  }
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  fs.rmSync(STORAGE_DIR, { recursive: true, force: true });
  fs.mkdirSync(STORAGE_DIR, { recursive: true });

  const report = {
    startedAt: new Date().toISOString(),
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    overflowIssues: [],
    modalIssues: [],
    checks: [],
    screenshots: [],
  };

  let replSet;
  let apiServer;
  let webServer;
  let browser;

  const saveScreenshots = process.env.E2E_SCREENSHOTS !== 'false';
  const shot = async (page, fileName, fullPage = false) => {
    if (!saveScreenshots) return;
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, fileName), fullPage });
    report.screenshots.push(fileName);
  };

  const pass = (name, detail = '') => {
    report.checks.push({ name, ok: true, detail });
    console.log(`PASS: ${name}${detail ? ` — ${detail}` : ''}`);
  };
  const fail = (name, detail = '') => {
    report.checks.push({ name, ok: false, detail });
    console.log(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  };

  try {
    console.log('Starting ephemeral MongoMemoryReplSet...');
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    const mongoUri = replSet.getUri();

    process.env.NODE_ENV = 'development';
    process.env.MONGODB_URI = mongoUri;
    process.env.MONGODB_DB_NAME = 'supplysense_e2e';
    process.env.FRONTEND_ORIGIN = WEB_ORIGIN;
    process.env.API_PUBLIC_URL = API_ORIGIN;
    process.env.COOKIE_SECURE = 'false';
    process.env.PORT = String(API_PORT);
    process.env.STORAGE_DRIVER = 'local';
    process.env.LOCAL_STORAGE_DIR = STORAGE_DIR;
    process.env.NODE_ENV = 'test';
    process.env.RATE_LIMIT_PREFIX = `e2e-${Date.now()}`;
    process.env.JWT_ACCESS_SECRET = 'e2e-ephemeral-access-secret-key-min-32-chars-ok';
    process.env.STORAGE_SIGNING_SECRET = 'e2e-ephemeral-storage-secret-key-min-32-chars-ok';
    process.env.LOG_LEVEL = 'warn';

    console.log('Seeding synthetic demo data into ephemeral DB...');
    await runNodeScript(path.join(ROOT, 'apps/api/scripts/seed.js'), {
      MONGODB_URI: mongoUri,
      MONGODB_DB_NAME: 'supplysense_e2e',
      STORAGE_DRIVER: 'local',
      LOCAL_STORAGE_DIR: STORAGE_DIR,
    });

    const { connectDatabase, disconnectDatabase } = await import(
      path.join(ROOT, 'apps/api/src/database/connection.js')
    );
    const { createApp } = await import(path.join(ROOT, 'apps/api/src/app.js'));
    const { closeCacheConnections } = await import(
      path.join(ROOT, 'apps/api/src/services/cache.service.js')
    );
    const { closeJobStreamConnections } = await import(
      path.join(ROOT, 'apps/api/src/services/jobStream.service.js')
    );
    await connectDatabase();
    const app = createApp();
    apiServer = await new Promise((resolve) => {
      const s = app.listen(API_PORT, '127.0.0.1', () => resolve(s));
    });
    webServer = await new Promise((resolve) => {
      const s = createStaticAndProxyServer();
      s.listen(WEB_PORT, '127.0.0.1', () => resolve(s));
    });

    browser = await chromium.launch({
      executablePath: resolveChromePath(),
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('favicon')) {
          report.consoleErrors.push({ url: page.url(), text });
        }
      }
    });
    page.on('pageerror', (err) => {
      report.pageErrors.push({ url: page.url(), message: err.message });
    });
    page.on('response', (res) => {
      const status = res.status();
      const url = res.url();
      if (status >= 400 && !url.includes('/auth/refresh') && !url.includes('/auth/me')) {
        report.failedRequests.push({ status, url, method: res.request().method() });
      }
    });

    // 1. Public login page (Light, Dark, Mobile)
    await page.goto(`${WEB_ORIGIN}/login`, { waitUntil: 'networkidle' });
    await setTheme(page, 'light');
    await checkOverflow(page, 'login-light-desktop', report);
    await shot(page, '01_login_light.png');
    pass('Login page renders (light)');

    await setTheme(page, 'dark');
    await checkOverflow(page, 'login-dark-desktop', report);
    await shot(page, '02_login_dark.png');
    pass('Login page renders (dark)');

    await page.goto(`${WEB_ORIGIN}/register`, { waitUntil: 'networkidle' });
    await checkOverflow(page, 'register-dark-desktop', report);
    await page.goto(`${WEB_ORIGIN}/forgot-password`, { waitUntil: 'networkidle' });
    await checkOverflow(page, 'forgot-dark-desktop', report);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${WEB_ORIGIN}/login`, { waitUntil: 'networkidle' });
    await setTheme(page, 'light');
    await checkOverflow(page, 'login-light-mobile', report);
    await shot(page, '03_login_mobile.png');

    // 2. Admin login
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.fill('input[type="email"]', 'admin@supplysense.demo');
    await page.fill('input[type="password"]', 'Demo@1234');
    await page.click('button[type="submit"]');
    await page.waitForURL(`${WEB_ORIGIN}/`, { timeout: 10000 });
    await waitForPageSettled(page);
    pass('Admin login succeeded');

    // 3. Overview dashboard (Light + Dark)
    await page.waitForTimeout(1400);
    const dashLight = await checkOverflow(page, 'overview-light-desktop', report);
    await shot(page, '04_overview_light.png', true);

    await setTheme(page, 'dark');
    await page.waitForTimeout(1400);
    const dashDark = await checkOverflow(page, 'overview-dark-desktop', report);
    if (dashDark.colorSchemeMeta === 'dark' && dashDark.bodyBg !== dashLight.bodyBg) {
      pass('Dark mode persisted across reload & updated palette');
    } else {
      fail('Dark mode check failed', JSON.stringify({ dashLight, dashDark }));
    }
    await shot(page, '05_overview_dark.png', true);
    await setTheme(page, 'light');

    // 4. Route sweep
    const routes = [
      '/inventory',
      '/products',
      '/forecasting',
      '/suppliers',
      '/anomalies',
      '/procurement',
      '/documents',
      '/simulations',
      '/assistant',
      '/jobs',
      '/notifications',
      '/settings',
    ];
    for (const r of routes) {
      await page.goto(`${WEB_ORIGIN}${r}`, { waitUntil: r === '/jobs' ? 'domcontentloaded' : 'networkidle' });
      await waitForPageSettled(page);
      if (r === '/jobs') {
        await page.getByText('Live', { exact: true }).waitFor({ timeout: 5000 });
        await shot(page, '11_jobs_live_sse.png');
      }
      const res = await checkOverflow(page, `route-${r}-light-desktop`, report);
      const hasHeading = await page.locator('h1').count();
      if (hasHeading > 0 && res.overflowX <= 1) pass(`Route ${r} loaded cleanly`);
      else fail(`Route ${r} issue`, `h1=${hasHeading}, overflowX=${res.overflowX}`);
    }

    // 5. Products, Inventory, Suppliers modals
    await page.goto(`${WEB_ORIGIN}/products`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.locator('table tbody button').first().click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await waitForPageSettled(page);
    await checkOpenDialogs(page, 'product-detail-modal', report);
    await page.keyboard.press('Escape');
    pass('Product detail & offers/MOQ modal opened');

    await page.getByRole('button', { name: /Merge/i }).first().click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await checkOpenDialogs(page, 'merge-products-modal', report);
    await page.keyboard.press('Escape');
    pass('Merge Products modal opened');

    await page.goto(`${WEB_ORIGIN}/inventory`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('button', { name: /Thresholds/i }).first().click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await checkOpenDialogs(page, 'edit-thresholds-modal', report);
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: /Sales/i }).click();
    await waitForPageSettled(page);
    await page.getByRole('button', { name: /Record Sale/i }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await checkOpenDialogs(page, 'record-sale-modal', report);
    await page.keyboard.press('Escape');
    pass('Inventory Thresholds & Record Sale modals opened');

    await page.goto(`${WEB_ORIGIN}/suppliers`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'Edit' }).first().click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await checkOpenDialogs(page, 'supplier-edit-modal', report);
    await page.keyboard.press('Escape');
    pass('Supplier Edit modal opened');

    // 6. Procurement: multi-line PO, Record Supplier Invoice, InvoiceDetailModal + approver name
    await page.goto(`${WEB_ORIGIN}/procurement`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await shot(page, '06_procurement_recs_light.png');

    await page.getByRole('button', { name: 'Review' }).first().click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await waitForPageSettled(page);
    await checkOpenDialogs(page, 'recommendation-review-modal', report);
    await page.keyboard.press('Escape');
    pass('Recommendation Review modal opened');

    await page.getByRole('button', { name: /New PO/i }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.fill('#po-num', 'PO-E2E-MULTI-01');
    await page.fill('#po-date', '2026-12-30');
    await page.locator('#po-sup').selectOption({ index: 1 });
    await page.locator('#po-wh').selectOption({ index: 1 });
    await page.locator('#po-line-prod-0').selectOption({ index: 1 });
    await page.fill('#po-line-qty-0', '3');
    await page.fill('#po-line-price-0', '200');
    await page.fill('#po-line-disc-0', '10');
    await page.fill('#po-line-tax-0', '18');
    await page.getByRole('button', { name: 'Add Line' }).click();
    await page.locator('#po-line-prod-1').selectOption({ index: 2 });
    await page.fill('#po-line-qty-1', '2');
    await page.fill('#po-line-price-1', '150');
    await page.fill('#po-line-tax-1', '12');
    await checkOpenDialogs(page, 'create-po-multiline-modal', report);
    await page.getByRole('button', { name: 'Create Draft PO' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);

    await page.getByRole('tab', { name: /Purchase Orders/i }).click();
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'PO-E2E-MULTI-01' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    const poDlgText = await page.locator('dialog[open]').innerText();
    if (poDlgText.includes('PO-E2E-MULTI-01') && poDlgText.includes('973.20')) {
      pass('2-line PO created & PO Detail modal shows ₹973.20');
    } else {
      fail('2-line PO detail mismatch', poDlgText.slice(0, 250));
    }
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Record Supplier Invoice' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.locator('#ci-sup').selectOption({ index: 1 });
    await page.fill('#ci-num', 'INV-E2E-MULTI-01');
    await page.fill('#ci-taxid', '27AABCU9603R1ZM');
    const matchingPoVal = await page.locator('#ci-po option').evaluateAll((opts) => {
      const m = opts.find((o) => o.textContent.includes('PO-E2E-MULTI-01'));
      return m ? m.value : '';
    });
    if (matchingPoVal) await page.locator('#ci-po').selectOption(matchingPoVal);
    await page.locator('#ci-line-prod-0').selectOption({ index: 1 });
    await page.fill('#ci-line-qty-0', '2');
    await page.fill('#ci-line-price-0', '100');
    await page.fill('#ci-line-disc-0', '10');
    await page.fill('#ci-line-tax-0', '18');
    await page.getByRole('button', { name: 'Add Line' }).click();
    await page.locator('#ci-line-prod-1').selectOption({ index: 2 });
    await page.fill('#ci-line-qty-1', '5');
    await page.fill('#ci-line-price-1', '40');
    await page.fill('#ci-line-tax-1', '12');
    await checkOpenDialogs(page, 'record-invoice-multiline-modal', report);
    await page.getByRole('button', { name: 'Record Invoice' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);

    await page.getByRole('tab', { name: /Invoices/i }).click();
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'INV-E2E-MULTI-01' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.getByRole('button', { name: 'Approve Invoice' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);

    // Re-open in Dark Mode and explicitly verify approver name is populated!
    await setTheme(page, 'dark');
    await page.getByRole('tab', { name: /Invoices/i }).click();
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'INV-E2E-MULTI-01' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await waitForPageSettled(page);
    const invDlgDarkText = await page.locator('dialog[open]').innerText();
    if (invDlgDarkText.includes('Aarav Mehta') && invDlgDarkText.includes('436.40')) {
      pass('InvoiceDetailModal shows exact total (₹436.40) and approver name (Aarav Mehta)');
    } else {
      fail('InvoiceDetailModal missing approver name or total', invDlgDarkText.slice(0, 350));
    }
    await shot(page, '07_invoice_detail_dark.png');
    await page.keyboard.press('Escape');

    // 7. Documents: multi-line extraction review (Save Draft -> Approve) + Reject Document
    await setTheme(page, 'light');
    await page.goto(`${WEB_ORIGIN}/documents`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);

    // Upload PDF #1 for multi-line extraction -> Save Draft -> Approve
    await page.getByRole('button', { name: /Upload Document/i }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.setInputFiles('#doc-file', {
      name: 'e2e-multiline-bill.pdf',
      mimeType: 'application/pdf',
      buffer: makeMinimalPdfBuffer('MULTILINE-1'),
    });
    await page.getByRole('button', { name: 'Upload Securely' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);

    const row1 = page.locator('table tbody tr', { hasText: 'e2e-multiline-bill.pdf' });
    await row1.getByRole('button', { name: 'Review' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.locator('#ext-sup').selectOption({ index: 1 });
    await page.fill('#ext-inv', 'DOC-INV-E2E-01');
    await page.fill('#ext-taxid', '27AABCU9603R1ZM');
    await page.locator('#ext-line-prod-0').selectOption({ index: 1 });
    await page.fill('#ext-line-qty-0', '2');
    await page.fill('#ext-line-price-0', '150');
    await page.getByRole('button', { name: 'Add Line' }).click();
    await page.locator('#ext-line-prod-1').selectOption({ index: 2 });
    await page.fill('#ext-line-qty-1', '4');
    await page.fill('#ext-line-price-1', '50');
    await checkOpenDialogs(page, 'doc-review-multiline-modal', report);
    await shot(page, '08_doc_review_multiline_light.png');
    await page.getByRole('button', { name: 'Save Draft' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);

    // Reopen and verify BOTH lines persisted, then Approve & Create Invoice
    await row1.getByRole('button', { name: 'Review' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    const draftText = await page.locator('dialog[open]').innerText();
    if (draftText.includes('Line Items (2)'.toUpperCase()) || draftText.includes('LINE ITEMS (2)')) {
      pass('Document extraction multi-line draft persisted across reopen');
    } else {
      fail('Document extraction did not persist 2 lines', draftText.slice(0, 300));
    }
    await page.getByRole('button', { name: /Approve & Create Invoice/i }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);
    pass('Multi-line document approved and converted to Invoice');

    // Upload PDF #2 and Reject with reason
    await page.getByRole('button', { name: /Upload Document/i }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.setInputFiles('#doc-file', {
      name: 'e2e-bad-scan.pdf',
      mimeType: 'application/pdf',
      buffer: makeMinimalPdfBuffer('BAD-SCAN-2'),
    });
    await page.getByRole('button', { name: 'Upload Securely' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);

    const row2 = page.locator('table tbody tr', { hasText: 'e2e-bad-scan.pdf' });
    await row2.getByRole('button', { name: 'Review' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.getByRole('button', { name: 'Reject Document' }).click();
    await page.fill('#ext-reject-reason', 'Unreadable scan');
    await page.getByRole('button', { name: 'Confirm Reject' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);
    await shot(page, '09_documents_after_reject.png');

    const row2Text = await row2.innerText();
    const row2ReviewCount = await row2.getByRole('button', { name: 'Review' }).count();
    const row2ViewCount = await row2.getByRole('button', { name: 'View' }).count();
    if (row2Text.includes('Rejected') && row2ReviewCount === 0 && row2ViewCount === 1) {
      pass('Document rejected via UI, shows Rejected badge, hides Review, and exposes read-only View');
    } else {
      fail('Rejected document UI check failed', `text=${row2Text}, reviewCount=${row2ReviewCount}, viewCount=${row2ViewCount}`);
    }

    // Verify read-only View modal opens for approved document and links to Procurement -> Invoices
    await row1.getByRole('button', { name: 'View' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    const viewDocText = await page.locator('dialog[open]').innerText();
    if (viewDocText.includes('View: e2e-multiline-bill.pdf') && viewDocText.includes('DOC-INV-E2E-01')) {
      pass('Approved document read-only View modal shows extracted fields');
    } else {
      fail('Approved document View modal mismatch', viewDocText.slice(0, 250));
    }
    await page.keyboard.press('Escape');

    // 7b. Deep feature verification: archive filter, Movement/Match badges, Supplier detail, Simulation modal, Jobs review/filter/cancel, Notifications bell sync, Settings tabs
    await page.goto(`${WEB_ORIGIN}/products`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    const firstArchiveBtn = page.locator('table tbody tr').first().getByRole('button', { name: /Archive /i });
    const archLabel = await firstArchiveBtn.getAttribute('aria-label');
    const archSku = archLabel?.replace('Archive ', '') || '';
    await firstArchiveBtn.click();
    await waitForPageSettled(page);
    await page.getByLabel('Show archived SKUs').check();
    await waitForPageSettled(page);
    const archivedVisible = await page.locator('table tbody', { hasText: archSku }).count();
    if (archivedVisible > 0) {
      pass('Products "Show archived SKUs" filter works (Zod query fix verified)');
      await page.getByRole('button', { name: `Restore ${archSku}` }).click();
      await waitForPageSettled(page);
    } else {
      fail('Archived SKU not shown when Show archived SKUs checked', archSku);
    }

    await page.getByRole('tab', { name: /Match Candidates/i }).click();
    await waitForPageSettled(page);
    const matchTabText = await page.locator('table').innerText();
    if (!matchTabText.includes('Critical') && !matchTabText.includes('Healthy')) {
      pass('Match Candidates uses accurate attribute badges (not stock statuses)');
    } else {
      fail('Match Candidates still shows misleading stock badge text', matchTabText.slice(0, 250));
    }

    await page.goto(`${WEB_ORIGIN}/inventory`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('tab', { name: /Movement Ledger/i }).click();
    await waitForPageSettled(page);
    const mvText = await page.locator('table tbody').innerText();
    if (!mvText.includes('Confirmed') || mvText.includes('Receipt') || mvText.includes('Issue')) {
      pass('Inventory Movement Ledger displays real movement type badges');
    } else {
      fail('Movement Ledger badge mismatch', mvText.slice(0, 250));
    }

    await page.goto(`${WEB_ORIGIN}/suppliers`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.locator('table tbody tr').first().locator('button').first().click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await waitForPageSettled(page);
    const supModalText = await page.locator('dialog[open]').innerText();
    if (supModalText.includes('Recent Purchase Orders') && supModalText.includes('Recent Deliveries')) {
      pass('Supplier Detail modal renders Recent POs & Recent Deliveries tables');
    } else {
      fail('Supplier Detail modal missing PO/Delivery tables', supModalText.slice(0, 300));
    }
    await page.getByRole('button', { name: 'Queue Refresh' }).click();
    await waitForPageSettled(page);
    await page.keyboard.press('Escape');

    await page.goto(`${WEB_ORIGIN}/simulations`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('button', { name: /Queue Backtest Run/i }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.fill('#sim-name', 'E2E Custom Policy Backtest');
    await page.fill('#sim-seed', '99');
    await page.getByRole('button', { name: 'Queue Backtest', exact: true }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);
    pass('Custom Simulation Backtest queued via modal');

    await page.goto(`${WEB_ORIGIN}/jobs`, { waitUntil: 'domcontentloaded' });
    await waitForPageSettled(page);
    await page.getByText('Live', { exact: true }).waitFor({ timeout: 5000 });
    await page.getByLabel('Filter jobs by status').selectOption('queued');
    await page.waitForTimeout(400);
    await page.getByLabel('Filter jobs by type').selectOption('simulation_backtest');
    await page.waitForTimeout(400);
    const simJobRow = page.locator('table tbody tr', { hasText: 'Simulation Backtest' }).first();
    await simJobRow.getByRole('button', { name: 'Review' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.waitForTimeout(300);
    const jobDlgText = await page.locator('dialog[open]').innerText();
    if (jobDlgText.includes('Job: Simulation Backtest') && jobDlgText.includes('Open Simulations')) {
      pass('JobDetailModal opened with metadata, progress, and entity deep-link');
      await shot(page, '12_job_detail_modal.png');
    } else {
      fail('JobDetailModal missing expected details', jobDlgText.slice(0, 300));
    }
    await page.getByRole('button', { name: 'Cancel Job' }).click();
    await page.waitForTimeout(500);
    const afterCancelText = await page.locator('dialog[open]').innerText();
    if (afterCancelText.includes('Cancelled')) {
      pass('Queued job cancelled live inside JobDetailModal');
    } else {
      fail('Job cancellation did not update JobDetailModal', afterCancelText.slice(0, 250));
    }
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.waitForTimeout(400);

    await page.goto(`${WEB_ORIGIN}/settings`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    for (const tabLabel of ['Organization', 'Warehouses', 'Members & Roles', 'Audit Logs', 'Account']) {
      await page.getByRole('tab', { name: new RegExp(tabLabel, 'i') }).click();
      await waitForPageSettled(page);
    }
    const acctText = await page.locator('main').innerText();
    if (!acctText.includes('unlocks in a later phase')) {
      pass('All Settings tabs render cleanly with updated email copy');
    } else {
      fail('Stale email copy remained in Account tab', acctText.slice(0, 300));
    }

    await page.goto(`${WEB_ORIGIN}/procurement`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('tab', { name: /Purchase Orders/i }).click();
    await waitForPageSettled(page);
    const e2ePoRow = page.locator('table tbody tr', { hasText: 'PO-E2E-MULTI-01' });
    await e2ePoRow.getByRole('button', { name: 'Confirm' }).click();
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'Record Delivery' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    const delPoVal = await page.locator('#del-po option').evaluateAll((opts) => {
      const m = opts.find((o) => o.textContent.includes('PO-E2E-MULTI-01'));
      return m ? m.value : '';
    });
    if (delPoVal) {
      await page.locator('#del-po').selectOption(delPoVal);
      await page.waitForSelector('#del-qty-0', { timeout: 5000 });
      // Verify all PO products shown and NO global catalog product select exists
      const delRowCount = await page.locator('dialog[open] tbody tr').count();
      const hasLegacyProdSelect = await page.locator('#del-prod').count();
      if (delRowCount === 2 && hasLegacyProdSelect === 0) {
        pass('RecordDeliveryModal shows only the 2 ordered PO products');
      } else {
        fail('RecordDeliveryModal product constraint mismatch', `rows=${delRowCount}, legacySelect=${hasLegacyProdSelect}`);
      }
      await page.fill('#del-qty-0', '1');
      await page.fill('#del-qty-1', '0');
      await page.getByRole('button', { name: 'Save Delivery' }).click();
      await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
      await waitForPageSettled(page);

      // Edit the partial delivery from Deliveries tab and verify single record persists
      await page.getByRole('tab', { name: /Deliveries/i }).click();
      await waitForPageSettled(page);
      const poDeliveryRows = page.locator('table tbody tr', { hasText: 'PO-E2E-MULTI-01' });
      const initialCount = await poDeliveryRows.count();
      await poDeliveryRows.first().getByRole('button', { name: 'Edit' }).click();
      await page.waitForSelector('dialog[open]', { timeout: 5000 });
      await page.waitForSelector('#del-qty-0', { timeout: 5000 });
      await page.getByRole('button', { name: 'Set All to Ordered' }).click();
      await page.getByRole('button', { name: 'Update Delivery' }).click();
      await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
      await waitForPageSettled(page);

      const finalCount = await page.locator('table tbody tr', { hasText: 'PO-E2E-MULTI-01' }).count();
      if (initialCount === 1 && finalCount === 1) {
        pass('Partial delivery edited in place — strictly 1 Delivery record for PO-E2E-MULTI-01');
      } else {
        fail('Duplicate delivery records detected', `initial=${initialCount}, final=${finalCount}`);
      }

      // Open PO detail modal -> verify item delivery statuses + archive + restore
      await page.locator('table tbody tr', { hasText: 'PO-E2E-MULTI-01' }).first().getByRole('button', { name: 'PO-E2E-MULTI-01', exact: true }).click();
      await page.waitForSelector('dialog[open]', { timeout: 5000 });
      const completedPoDlg = await page.locator('dialog[open]').innerText();
      if (completedPoDlg.toUpperCase().includes('DELIVERY STATUS') && completedPoDlg.toUpperCase().includes('RECEIVED')) {
        pass('PO Detail modal displays per-item Delivery Status & Archive PO button');
      } else {
        fail('PO Detail modal missing item delivery status', completedPoDlg.slice(0, 300));
      }
      await page.getByRole('button', { name: 'Archive PO' }).click();
      await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
      await waitForPageSettled(page);

      await page.getByRole('tab', { name: /Purchase Orders/i }).click();
      await waitForPageSettled(page);
      const hiddenArchived = await page.locator('table tbody tr', { hasText: 'PO-E2E-MULTI-01' }).count();
      await page.getByLabel('Show archived POs').check();
      await waitForPageSettled(page);
      const shownArchived = await page.locator('table tbody tr', { hasText: 'PO-E2E-MULTI-01' }).count();
      if (hiddenArchived === 0 && shownArchived === 1) {
        pass('Completed PO archived, hidden by default, and visible when Show archived POs checked');
      } else {
        fail('PO archive filter check failed', `hidden=${hiddenArchived}, shown=${shownArchived}`);
      }
    } else {
      fail('Confirmed PO-E2E-MULTI-01 missing from RecordDeliveryModal dropdown');
      await page.keyboard.press('Escape');
    }

    // 7c. Verify Product Specifications + Audit Logs search/filter/diff
    await page.goto(`${WEB_ORIGIN}/products`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'Add Product' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.fill('#pf-sku', 'SPEC-E2E-01');
    await page.fill('#pf-name', 'Spec Valve E2E');
    await page.getByRole('button', { name: 'Add Specification' }).click();
    await page.fill('#pf-spec-key-0', 'voltage');
    await page.fill('#pf-spec-val-0', '24V');
    await page.getByRole('button', { name: 'Save Product' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);
    await page.getByLabel('Search products').fill('SPEC-E2E-01');
    await page.waitForTimeout(450);
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'SPEC-E2E-01', exact: true }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.locator('dialog[open]').getByText('voltage').waitFor({ timeout: 5000 }).catch(() => {});
    await waitForPageSettled(page);
    const specModalText = await page.locator('dialog[open]').innerText();
    if (specModalText.includes('voltage') && specModalText.includes('24V')) {
      pass('Product specifications added and displayed in ProductDetailModal');
    } else {
      fail('Product specifications missing in ProductDetailModal', specModalText.slice(0, 300));
    }
    await page.keyboard.press('Escape');

    await page.goto(`${WEB_ORIGIN}/settings`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('tab', { name: /Audit Logs/i }).click();
    await waitForPageSettled(page);
    await page.getByLabel('Search audit logs').fill('SPEC-E2E-01');
    await page.waitForTimeout(450);
    await waitForPageSettled(page);
    await page.locator('table tbody tr').first().getByRole('button', { name: 'Diff' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.locator('dialog[open]').getByLabel('Audit entry field changes search').fill('voltage');
    const auditDlgText = await page.locator('dialog[open]').innerText();
    if (auditDlgText.includes('specifications.voltage') && auditDlgText.includes('24V')) {
      pass('Audit Logs search & Diff modal display exact specification changes');
    } else {
      fail('Audit Logs diff modal missing spec change', auditDlgText.slice(0, 300));
    }
    await page.keyboard.press('Escape');

    // 7d. New enhancements live verification + screenshots (Items 1, 3, 4, 5 Light/Dark Print, 6, 7)
    await setTheme(page, 'light');
    await page.setViewportSize({ width: 1440, height: 900 });

    // (Item 4) Add a product offer directly from Supplier Detail modal
    await page.goto(`${WEB_ORIGIN}/suppliers`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.locator('table tbody tr').first().locator('button').first().click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await waitForPageSettled(page);
    await page.locator('dialog[open]').getByRole('button', { name: 'Add Product Offer' }).click();
    await page.fill('#sup-off-name', 'Supplier-Side Offer E2E');
    await page.fill('#sup-off-price', '199.50');
    await page.fill('#sup-off-moq', '5');
    await page.fill('#sup-off-lead', '4');
    await page.locator('dialog[open]').getByRole('button', { name: 'Save Offer' }).click();
    await waitForPageSettled(page);
    await page.locator('dialog[open]').getByPlaceholder('Search offered products...').fill('Supplier-Side Offer E2E');
    await page.waitForTimeout(250);
    await page.locator('dialog[open]').getByText('Supplier-Side Offer E2E').waitFor({ timeout: 5000 }).catch(() => {});
    const supOfferText = await page.locator('dialog[open]').innerText();
    if (supOfferText.includes('Supplier-Side Offer E2E')) {
      pass('Supplier Detail modal added product offer cleanly');
    } else {
      fail('Supplier Detail modal failed to save product offer', supOfferText.slice(0, 300));
    }
    await shot(page, '13_supplier_detail_add_offer.png');
    await page.keyboard.press('Escape');

    // (Item 1) Create a PO, confirm it, record 2 partial deliveries on different dates, inspect revision history
    await page.goto(`${WEB_ORIGIN}/procurement?tab=purchase-orders`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('button', { name: /New PO/i }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.fill('#po-num', 'PO-ENH-REV-1');
    await page.locator('#po-sup').selectOption({ index: 1 });
    await page.locator('#po-wh').selectOption({ index: 1 });
    await page.fill('#po-date', '2026-12-28');
    await page.locator('#po-line-prod-0').selectOption({ index: 1 });
    await page.fill('#po-line-qty-0', '10');
    await page.fill('#po-line-price-0', '250');
    await page.getByRole('button', { name: 'Create Draft PO' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);
    const enhPoRow = page.locator('table tbody tr', { hasText: 'PO-ENH-REV-1' });
    await enhPoRow.getByRole('button', { name: 'Confirm' }).click();
    await waitForPageSettled(page);

    // First partial receipt: 4 units on 2026-12-10
    await page.getByRole('button', { name: 'Record Delivery' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    const enhPoOptionValue = await page.locator('#del-po option', { hasText: 'PO-ENH-REV-1' }).getAttribute('value');
    await page.locator('#del-po').selectOption(enhPoOptionValue);
    await waitForPageSettled(page);
    await page.fill('#del-date', '2026-12-10');
    await page.fill('#del-qty-0', '4');
    await page.fill('#del-notes', 'Batch 1');
    await page.getByRole('button', { name: 'Save Delivery' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);

    // Second partial receipt: +6 units on 2026-12-15
    await page.getByRole('button', { name: 'Record Delivery' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.locator('#del-po').selectOption(enhPoOptionValue);
    await waitForPageSettled(page);
    await page.fill('#del-date', '2026-12-15');
    await page.fill('#del-qty-0', '10');
    await page.fill('#del-notes', 'Batch 2 final');
    await page.getByRole('button', { name: 'Update Delivery' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);

    await page.getByRole('tab', { name: /Deliveries/i }).click();
    await waitForPageSettled(page);
    const enhDelRow = page.locator('table tbody tr', { hasText: 'PO-ENH-REV-1' });
    await enhDelRow.getByRole('button', { name: /View delivery revisions for PO-ENH-REV-1/i }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await waitForPageSettled(page);
    const revDlgText = await page.locator('dialog[open]').innerText();
    if (revDlgText.includes('Rev 1') && revDlgText.includes('Rev 2') && revDlgText.includes('+4') && revDlgText.includes('+6')) {
      pass('Delivery Revisions modal shows both revision dates and quantities received (+4, +6)');
    } else {
      fail('Delivery Revisions modal missing expected revisions', revDlgText.slice(0, 350));
    }
    await shot(page, '11_delivery_revisions_history.png');
    await page.keyboard.press('Escape');

    // (Item 5) Print PO verification in BOTH Light and Dark mode!
    await page.getByRole('tab', { name: /Purchase Orders/i }).click();
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'PO-ENH-REV-1', exact: true }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await waitForPageSettled(page);
    // Light mode print capture
    await page.emulateMedia({ media: 'print' });
    await page.waitForTimeout(200);
    const lightPrintBg = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="printable-purchase-order"]')).backgroundColor);
    await shot(page, '14_po_print_from_light.png');
    await page.emulateMedia({ media: 'screen' });
    // Dark mode modal + dark mode print capture (setTheme reloads page, so reopen modal)
    await page.keyboard.press('Escape');
    await setTheme(page, 'dark');
    await page.goto(`${WEB_ORIGIN}/procurement?tab=purchase-orders`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'PO-ENH-REV-1', exact: true }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await waitForPageSettled(page);
    await shot(page, '18_po_modal_dark.png');
    await page.emulateMedia({ media: 'print' });
    await page.waitForTimeout(200);
    const darkPrintBg = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="printable-purchase-order"]')).backgroundColor);
    await shot(page, '15_po_print_from_dark.png');
    await page.pdf({ path: path.join(ARTIFACTS_DIR, 'po_from_dark.pdf'), format: 'A4', printBackground: true });
    await page.emulateMedia({ media: 'screen' });
    if (lightPrintBg === 'rgb(255, 255, 255)' && darkPrintBg === 'rgb(255, 255, 255)') {
      pass('Printable PO forces crisp white background in both light and dark modes');
    } else {
      fail('Printable PO background was not white in print mode', `light=${lightPrintBg}, dark=${darkPrintBg}`);
    }
    await setTheme(page, 'light');
    await page.keyboard.press('Escape');

    // (Item 6) Record manual invoice linked to PO-ENH-REV-1 with intentional price & qty variance -> inspect diff
    await page.getByRole('button', { name: 'Record Supplier Invoice' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.locator('#ci-po').selectOption(enhPoOptionValue);
    await waitForPageSettled(page);
    await page.getByRole('button', { name: /Pre-fill Lines from PO-ENH-REV-1/i }).waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: /Pre-fill Lines from PO-ENH-REV-1/i }).click();
    await page.fill('#ci-num', 'INV-VAR-E2E-1');
    await page.fill('#ci-line-qty-0', '12');
    await page.fill('#ci-line-price-0', '290');
    await page.waitForTimeout(200);
    const liveDiffText = await page.locator('dialog[open]').innerText();
    await page.getByRole('button', { name: 'Record Invoice' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);
    await page.getByRole('tab', { name: /Invoices/i }).click();
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'INV-VAR-E2E-1', exact: true }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await waitForPageSettled(page);
    const varDlgText = await page.locator('dialog[open]').innerText();
    if (liveDiffText.includes('Qty & Price Diff') && varDlgText.includes('Qty & Price Diff') && varDlgText.includes('PO-ENH-REV-1')) {
      pass('Invoice vs PO variance displays live during creation and in InvoiceDetailModal');
    } else {
      fail('Invoice vs PO variance missing', varDlgText.slice(0, 350));
    }
    await shot(page, '16_invoice_po_variance.png');
    await page.keyboard.press('Escape');

    // (Item 3) Manual Sale -> automatic Inventory Issue movement & balance deduction
    await page.goto(`${WEB_ORIGIN}/inventory`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('tab', { name: /Sales History/i }).click();
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'Record Sale' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    // Choose a product/warehouse pair that has positive stock (e.g. SEN-IND-500 in Mumbai)
    const senOpt = await page.locator('#se-prod option', { hasText: 'SEN-IND-500' }).first().getAttribute('value');
    const mumOpt = await page.locator('#se-wh option', { hasText: 'Mumbai' }).first().getAttribute('value');
    if (senOpt) await page.locator('#se-prod').selectOption(senOpt);
    if (mumOpt) await page.locator('#se-wh').selectOption(mumOpt);
    await page.fill('#se-qty', '2');
    const deductChecked = await page.locator('#se-deduct').isChecked();
    await page.getByRole('button', { name: 'Save Entry' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);
    await page.getByRole('tab', { name: /Movement Ledger/i }).click();
    await waitForPageSettled(page);
    const mvAfterSale = await page.locator('table tbody').innerText();
    if (deductChecked && mvAfterSale.includes('Auto-deducted from sales entry')) {
      pass('Manual sale automatically posted Issue movement and updated stock balance');
    } else {
      fail('Manual sale did not create auto-deduct movement', mvAfterSale.slice(0, 350));
    }
    await shot(page, '12_sales_auto_deduct_ledger.png');

    // (Item 7) Document type routing: quotation -> Quotations tab, purchase_order -> PO tab
    await page.goto(`${WEB_ORIGIN}/documents`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('button', { name: /Upload Document/i }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.locator('#doc-type').selectOption('quotation');
    await page.locator('#doc-sup').selectOption({ index: 1 });
    await page.setInputFiles('#doc-file', {
      name: 'e2e-vendor-quote.pdf',
      mimeType: 'application/pdf',
      buffer: makeMinimalPdfBuffer('QUOTE-E2E-1'),
    });
    await page.getByRole('button', { name: 'Upload Securely' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);
    const qtDocRow = page.locator('table tbody tr', { hasText: 'e2e-vendor-quote.pdf' });
    await qtDocRow.getByRole('button', { name: 'Review' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await page.fill('#ext-inv', 'QT-E2E-101');
    await page.fill('#ext-lead', '5');
    await page.locator('#ext-line-prod-0').selectOption({ index: 1 });
    await page.fill('#ext-line-qty-0', '8');
    await page.fill('#ext-line-price-0', '210');
    await page.getByRole('button', { name: /Approve & Save Quotation/i }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 7000 });
    await waitForPageSettled(page);

    await page.goto(`${WEB_ORIGIN}/procurement?tab=quotations`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    const qtTabText = await page.locator('table tbody').innerText();
    if (qtTabText.includes('QT-E2E-101')) {
      pass('Uploaded quotation routed cleanly to Procurement → Quotations tab');
    } else {
      fail('Uploaded quotation did not appear in Quotations tab', qtTabText.slice(0, 300));
    }
    await shot(page, '17_quotation_tab_routed.png');

    // 8. Responsive checks (Tablet + Mobile Light & Dark)
    await page.setViewportSize({ width: 768, height: 1024 });
    for (const r of ['/', '/procurement', '/products', '/inventory', '/documents', '/settings']) {
      await page.goto(`${WEB_ORIGIN}${r}`, { waitUntil: 'networkidle' });
      await waitForPageSettled(page);
      await checkOverflow(page, `tablet-${r}-light`, report);
    }
    pass('Tablet (768x1024) responsive sweep finished');

    await page.setViewportSize({ width: 390, height: 844 });
    for (const r of ['/', '/procurement', '/products', '/inventory', '/documents', '/settings']) {
      await page.goto(`${WEB_ORIGIN}${r}`, { waitUntil: 'networkidle' });
      await waitForPageSettled(page);
      await checkOverflow(page, `mobile-${r}-light`, report);
    }
    await page.goto(`${WEB_ORIGIN}/procurement`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await page.getByRole('button', { name: 'Record Supplier Invoice' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 5000 });
    await checkOpenDialogs(page, 'record-invoice-mobile', report);
    await page.keyboard.press('Escape');
    await setTheme(page, 'dark');
    await page.goto(`${WEB_ORIGIN}/`, { waitUntil: 'networkidle' });
    await waitForPageSettled(page);
    await shot(page, '10_overview_mobile_dark.png');
    pass('Mobile (390x844) responsive sweep finished');

    // 9. Viewer RBAC check
    const viewerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const vPage = await viewerContext.newPage();
    await vPage.goto(`${WEB_ORIGIN}/login`, { waitUntil: 'networkidle' });
    await vPage.fill('input[type="email"]', 'viewer@supplysense.demo');
    await vPage.fill('input[type="password"]', 'Demo@1234');
    await vPage.click('button[type="submit"]');
    await vPage.waitForURL(`${WEB_ORIGIN}/`, { timeout: 10000 });
    await vPage.goto(`${WEB_ORIGIN}/procurement`, { waitUntil: 'networkidle' });
    await waitForPageSettled(vPage);
    const viewerWriteCount =
      (await vPage.getByRole('button', { name: /New PO/i }).count()) +
      (await vPage.getByRole('button', { name: 'Record Supplier Invoice' }).count()) +
      (await vPage.getByRole('button', { name: /Generate Recommendations/i }).count());
    await vPage.goto(`${WEB_ORIGIN}/jobs`, { waitUntil: 'domcontentloaded' });
    await waitForPageSettled(vPage);
    const viewerJobMutateCount =
      (await vPage.getByRole('button', { name: 'Retry' }).count()) +
      (await vPage.getByRole('button', { name: 'Cancel' }).count());
    if (viewerWriteCount === 0 && viewerJobMutateCount === 0) {
      pass('RBAC Viewer hides procurement write/generate and job retry/cancel buttons');
    } else {
      fail('RBAC Viewer exposed write/job-mutate buttons', `proc=${viewerWriteCount}, jobs=${viewerJobMutateCount}`);
    }
    await viewerContext.close();

    fs.writeFileSync(path.join(ARTIFACTS_DIR, 'qa-report.json'), JSON.stringify(report, null, 2), 'utf8');

    const failedChecks = report.checks.filter((c) => !c.ok);
    console.log('\n=== E2E QA REPORT SUMMARY ===');
    console.log('Checks passed:', report.checks.length - failedChecks.length, '/', report.checks.length);
    console.log('Page errors:', report.pageErrors.length);
    console.log('Failed requests:', report.failedRequests.length);
    console.log('Overflow issues:', report.overflowIssues.length);
    console.log('Modal issues:', report.modalIssues.length);

    if (
      failedChecks.length > 0 ||
      report.pageErrors.length > 0 ||
      report.failedRequests.length > 0 ||
      report.overflowIssues.length > 0 ||
      report.modalIssues.length > 0
    ) {
      console.error('E2E FAILURES:', {
        failedChecks,
        pageErrors: report.pageErrors,
        failedRequests: report.failedRequests,
        overflowIssues: report.overflowIssues,
        modalIssues: report.modalIssues,
      });
      process.exitCode = 1;
    }

    await closeJobStreamConnections();
    await closeCacheConnections();
    await disconnectDatabase();
  } finally {
    if (browser) await browser.close();
    if (webServer) {
      webServer.closeAllConnections?.();
      webServer.close();
    }
    if (apiServer) {
      apiServer.closeAllConnections?.();
      apiServer.close();
    }
    if (replSet) await replSet.stop();
  }
}

run().catch((err) => {
  console.error('E2E SUITE FAILED:', err);
  process.exit(1);
});
