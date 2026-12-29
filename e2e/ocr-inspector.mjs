import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { validateFileMagicBytes } from '../apps/api/src/utils/fileValidation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const REPORT_DIR = path.join(ROOT, 'ai-services/eval_reports');
const SAMPLE_DOCS_DIR = path.join(ROOT, 'datasets/sample_documents');
const SCREENSHOT_DIR = path.join(__dirname, 'artifacts/ocr');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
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
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('No Chrome/Chromium binary found. Set CHROME_PATH.');
  return found;
}

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const rel = cleanUrl === '/' ? '/ocr_inspector.html' : cleanUrl;
      const target = path.resolve(rootDir, `.${rel}`);
      if (!target.startsWith(path.resolve(rootDir))) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(target).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

function verifyNodeMagicBytesCompatibility() {
  const manifestPath = path.join(SAMPLE_DOCS_DIR, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  let passed = 0;
  for (const entry of manifest.documents) {
    const buf = fs.readFileSync(path.join(SAMPLE_DOCS_DIR, entry.file_name));
    const check = validateFileMagicBytes(buf, entry.mime_type);
    if (!check.valid) {
      throw new Error(`Node magic-byte check failed for ${entry.file_name}: ${check.reason}`);
    }
    passed += 1;
  }
  return passed;
}

async function run() {
  if (!fs.existsSync(path.join(REPORT_DIR, 'ocr_inspector.html'))) {
    throw new Error('ocr_inspector.html not found. Run OCR benchmark runner first.');
  }
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  const magicChecked = verifyNodeMagicBytesCompatibility();
  const checks = [];
  const assert = (cond, msg) => {
    if (!cond) throw new Error(`Assertion failed: ${msg}`);
    checks.push(msg);
  };
  assert(magicChecked >= 16, `All ${magicChecked} generated sample docs pass Node validateFileMagicBytes()`);

  const { server, origin } = await startStaticServer(REPORT_DIR);
  const browser = await chromium.launch({
    executablePath: resolveChromePath(),
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`${msg.text()} (${msg.location()?.url || ''})`);
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      if (res.status() >= 400) failedRequests.push(`${res.status()} ${res.url()}`);
    });

    await page.goto(`${origin}/ocr_inspector.html`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#kpis .card');

    const kpiText = await page.locator('#kpis').innerText();
    assert(!kpiText.includes('NaN') && !kpiText.includes('undefined'), 'KPI cards contain valid numeric metrics');
    const docCount = await page.locator('#doc-list .doc-item').count();
    assert(docCount >= 16, `Inspector lists ${docCount} evaluated documents`);

    // 1. Inspect clean digital PDF visual overlay (Light)
    await page.selectOption('#tier-filter', 'clean_digital');
    await page.waitForSelector('.canvas-stage img');
    await page.waitForFunction(() => {
      const img = document.querySelector('.canvas-stage img');
      return img && img.complete && img.naturalWidth > 0;
    });
    const boxCheck = await page.evaluate(() => {
      const stage = document.querySelector('.canvas-stage').getBoundingClientRect();
      const boxes = [...document.querySelectorAll('.bbox-token')];
      const inside = boxes.every((el) => {
        const r = el.getBoundingClientRect();
        return r.left >= stage.left - 2 && r.right <= stage.right + 2 && r.top >= stage.top - 2 && r.bottom <= stage.bottom + 2;
      });
      return { count: boxes.length, inside };
    });
    assert(boxCheck.count > 5 && boxCheck.inside, `Clean digital PDF renders ${boxCheck.count} token boxes strictly inside image`);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01_clean_digital_light.png'), fullPage: true });

    // Toggle tokens off & back on
    await page.click('#toggle-tokens');
    assert((await page.locator('.bbox-token').count()) === 0, 'Token box toggle hides token overlays');
    await page.click('#toggle-tokens');
    assert((await page.locator('.bbox-token').count()) > 5, 'Token box toggle restores token overlays');

    // Switch to Tables & KV tabs
    await page.getByRole('tab', { name: /Tables/ }).click();
    assert((await page.locator('#detail-panel table tbody tr').count()) >= 1, 'Tables tab renders reconstructed table rows');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02_tables_view_light.png'), fullPage: true });

    await page.getByRole('tab', { name: /KV Pairs/ }).click();
    assert((await page.locator('#detail-panel table tbody tr').count()) >= 3, 'KV Pairs tab renders extracted metadata pairs');

    // 2. Inspect hybrid mixed PDF (Page 1 digital -> Page 2 OCR)
    await page.getByRole('tab', { name: 'Visual Overlay' }).click();
    await page.selectOption('#tier-filter', 'hybrid_mixed');
    await page.waitForSelector('.canvas-stage img');
    const p1Meta = await page.locator('#detail-panel').innerText();
    assert(p1Meta.includes('pymupdf_text'), 'Hybrid PDF page 1 routed via pymupdf_text');
    await page.locator('#detail-panel button', { hasText: '2' }).first().click();
    await page.waitForFunction(() => document.querySelector('#detail-panel').innerText.includes('(ocr)'));
    await page.waitForFunction(() => {
      const img = document.querySelector('.canvas-stage img');
      return img && img.complete && img.naturalWidth > 0;
    });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03_hybrid_page2_ocr.png'), fullPage: true });
    assert(true, 'Hybrid PDF page 2 routed via OCR with rendered preview');

    // 3. Inspect scan_heavy in Dark mode + prompt-injection flag check
    await page.click('#theme-toggle');
    await page.selectOption('#tier-filter', 'scan_heavy');
    await page.fill('#search-input', 'DOC-0004');
    await page.waitForSelector('.canvas-stage img');
    await page.waitForFunction(() => {
      const img = document.querySelector('.canvas-stage img');
      return img && img.complete && img.naturalWidth > 0;
    });
    const injAlertCount = await page.locator('.flag-box').count();
    assert(injAlertCount >= 1, 'Prompt-injection fixture displays security warning flag safely');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04_scan_heavy_injection_dark.png'), fullPage: true });

    // 4. Inspect tabular XLSX sheet parsing
    await page.fill('#search-input', '');
    await page.selectOption('#tier-filter', 'tabular');
    await page.getByRole('tab', { name: /Tables/ }).click();
    assert((await page.locator('#detail-panel table tbody tr').count()) >= 1, 'Tabular CSV/XLSX parsed into HTML table');

    // 5. Desktop overflow check
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert(!desktopOverflow, 'No horizontal overflow at 1440x900 desktop viewport');

    // 6. Mobile viewport check (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.selectOption('#tier-filter', 'clean_digital');
    await page.getByRole('tab', { name: 'Visual Overlay' }).click();
    await page.waitForTimeout(150);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    assert(!mobileOverflow, 'No horizontal overflow at 390x844 mobile viewport');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05_mobile_inspector.png'), fullPage: true });

    assert(consoleErrors.length === 0, `Zero console errors (found: ${consoleErrors.join('; ')})`);
    assert(pageErrors.length === 0, `Zero page errors (found: ${pageErrors.join('; ')})`);
    assert(failedRequests.length === 0, `Zero failed HTTP requests (found: ${failedRequests.join('; ')})`);

    console.log(JSON.stringify({ status: 'ok', checksPassed: checks.length, checks }, null, 2));
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error('OCR Inspector Playwright check failed:', err);
  process.exit(1);
});
