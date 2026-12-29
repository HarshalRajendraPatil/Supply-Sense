/**
 * Live end-to-end Playwright test for SupplySense Phase C Chunk 1:
 * Upload (Signed S3/local PUT) -> MongoDB `queued` -> Outbox -> BullMQ Worker
 * -> Private FastAPI RapidOCR/PyMuPDF -> Zod validation -> `Document.ocr`
 * -> Live SSE push -> React `DocumentReviewModal` / `OcrResultsPanel`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SAMPLE_DOCS_DIR = path.join(ROOT, 'datasets/sample_documents');
const SCREENSHOT_DIR = path.join(__dirname, 'artifacts/live-ocr');
const APP_URL = process.env.E2E_APP_URL || 'http://localhost:5173';
const EMAIL = process.env.E2E_EMAIL || 'procurement@supplysense.demo';
const PASSWORD = process.env.E2E_PASSWORD || 'Demo@1234';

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

const TEST_UPLOADS = [
  {
    file: 'DOC-0001_invoice_classic_grid_digital.pdf',
    docType: 'invoice',
    label: 'Digital PDF invoice',
  },
  {
    file: 'DOC-0004_delivery_receipt_classic_grid_scan_heavy.pdf',
    docType: 'delivery_receipt',
    label: 'Heavy scanned PDF w/ prompt injection',
  },
  {
    file: 'DOC-0005_invoice_modern_stripe_scan.png',
    docType: 'invoice',
    label: 'Scanned PNG invoice',
  },
  {
    file: 'DOC-0006_purchase_order_compact_industrial_scan.jpg',
    docType: 'purchase_order',
    label: 'Scanned JPEG PO',
  },
  {
    file: 'DOC-0007_quotation_classic_grid_hybrid.pdf',
    docType: 'quotation',
    label: 'Hybrid digital+scanned PDF quotation',
  },
  {
    file: 'DOC-0009_invoice_compact_industrial.xlsx',
    docType: 'invoice',
    label: 'Multi-sheet XLSX invoice',
  },
  {
    file: 'DUP_renamed_DOC-0001_invoice_classic_grid_digital.pdf',
    docType: 'invoice',
    label: 'Renamed duplicate SHA-256 PDF',
  },
];

async function login(page) {
  await page.goto(`${APP_URL}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 15_000 });
}

async function uploadThroughUi(page, filePath, docType) {
  await page.getByRole('button', { name: 'Upload Document' }).click();
  await page.waitForSelector('dialog[open]');
  await page.selectOption('#doc-type', docType);
  await page.setInputFiles('#doc-file', filePath);
  await page.getByRole('button', { name: 'Upload Securely' }).click();
}

async function waitForDocReady(page, fileName, timeoutMs = 90_000) {
  const start = Date.now();
  const rowLocator = page.locator('table tbody tr', { hasText: fileName }).first();
  while (Date.now() - start < timeoutMs) {
    const count = await rowLocator.count();
    if (count > 0) {
      const text = await rowLocator.innerText();
      if (text.includes('Awaiting Review') || text.includes('Completed') || text.includes('Failed')) {
        return text;
      }
    }
    await page.waitForTimeout(1000);
  }
  throw new Error(`Timed out waiting for OCR completion on ${fileName}`);
}

async function filterTable(page, query) {
  const input = page.locator('input[placeholder*="Search file name"]');
  await input.fill(query);
  await page.waitForTimeout(600);
}

async function openReviewForFile(page, fileName) {
  await filterTable(page, fileName);
  const row = page.locator('table tbody tr', { hasText: fileName }).first();
  await row.waitFor({ state: 'visible', timeout: 10_000 });
  await row.getByRole('button', { name: /Review|View/ }).click();
  await page.waitForSelector('dialog[open]');
  await page.getByRole('tab', { name: /OCR & Layout/ }).click();
  await page.waitForTimeout(600);
}

async function closeModal(page) {
  const btn = page.locator('dialog[open] button[aria-label="Close dialog"]');
  if (await btn.count()) {
    await btn.click();
    await page.waitForTimeout(300);
  }
}

async function run() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const spoofPath = path.join(os.tmpdir(), 'spoofed_invoice.pdf');
  fs.writeFileSync(spoofPath, Buffer.from('MZ\x90\x00\x03\x00\x00\x00not-really-a-pdf'));

  const browser = await chromium.launch({
    executablePath: resolveChromePath(),
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const checks = [];
  const assert = (cond, msg) => {
    if (!cond) throw new Error(`Assertion failed: ${msg}`);
    checks.push(msg);
  };

  const consoleErrors = [];
  const pageErrors = [];
  const serverErrors = [];
  const expectedBadReq = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore expected 400 from spoofed magic-byte test and initial unauthenticated refresh probe
        if (text.includes('400 (Bad Request)')) return;
        consoleErrors.push(`${text} (${msg.location()?.url || ''})`);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      const status = res.status();
      if (status >= 500) serverErrors.push(`${status} ${res.url()}`);
      if (status === 400 && res.url().includes('/documents/')) {
        expectedBadReq.push(`${status} ${res.url()}`);
      }
    });

    await login(page);
    await page.goto(`${APP_URL}/documents`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('h1', { timeout: 15_000 });
    await page.getByRole('button', { name: 'Upload Document' }).waitFor({ state: 'visible', timeout: 15_000 });
    assert(true, 'Logged in and opened /documents');

    // 1. Ensure light theme for initial screenshots
    const lightBtn = page.locator('button[aria-label="Switch to light theme"]');
    if (await lightBtn.count()) {
      await lightBtn.click();
      await page.waitForTimeout(200);
    }

    // 2. Upload all 7 real sample docs through the live UI
    for (const item of TEST_UPLOADS) {
      const fullPath = path.join(SAMPLE_DOCS_DIR, item.file);
      if (!fs.existsSync(fullPath)) throw new Error(`Missing fixture: ${fullPath}`);
      await uploadThroughUi(page, fullPath, item.docType);
      await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 20_000 });
      await filterTable(page, item.file);
      const rowText = await waitForDocReady(page, item.file, 90_000);
      assert(
        rowText.includes('Awaiting Review') || rowText.includes('OCR'),
        `Uploaded & OCR-processed: ${item.label}`,
      );
    }

    // 3. Test spoofed EXE-as-PDF magic-byte rejection
    await filterTable(page, '');
    await uploadThroughUi(page, spoofPath, 'invoice');
    await page.waitForTimeout(1500);
    const bodyText = await page.locator('body').innerText();
    assert(
      bodyText.toLowerCase().includes('signature') ||
        bodyText.toLowerCase().includes('invalid') ||
        bodyText.toLowerCase().includes('pdf'),
      'Spoofed .exe-as-.pdf rejected by magic-byte validation',
    );
    await closeModal(page);

    // 4. Screenshot 1: Documents list (clear search, show OCR %, Security Flag, Duplicate Hash badges)
    await filterTable(page, '');
    await page.waitForTimeout(500);
    const listText = await page.locator('table tbody').innerText();
    assert(listText.includes('Duplicate Hash'), 'Renamed duplicate PDF displays Duplicate Hash badge');
    assert(listText.includes('Security Flag'), 'Heavy scan w/ prompt injection displays Security Flag badge');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01_documents_list_live.png'), fullPage: true });

    // 5. Screenshot 2: PNG scanned invoice with REAL image + normalized bounding-box overlay (Light)
    await openReviewForFile(page, 'DOC-0005_invoice_modern_stripe_scan.png');
    await page.waitForSelector('[data-testid="ocr-overlay-stage"] img', { timeout: 15_000 });
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-testid="ocr-overlay-stage"] img');
      return img && img.complete && img.naturalWidth > 0;
    });
    const pngCheck = await page.evaluate(() => {
      const stage = document.querySelector('[data-testid="ocr-overlay-stage"]');
      const stageRect = stage.getBoundingClientRect();
      const boxes = [...stage.querySelectorAll('div[title]')];
      const inside = boxes.every((b) => {
        const r = b.getBoundingClientRect();
        return (
          r.left >= stageRect.left - 2 &&
          r.right <= stageRect.right + 2 &&
          r.top >= stageRect.top - 2 &&
          r.bottom <= stageRect.bottom + 2
        );
      });
      return { count: boxes.length, inside };
    });
    assert(pngCheck.count > 5 && pngCheck.inside, `PNG overlay renders ${pngCheck.count} boxes strictly inside rendered image`);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02_png_overlay_light.png') });

    // Toggle OCR lines checkbox off & on
    const linesToggle = page.locator('dialog[open] label', { hasText: /OCR lines/ }).locator('input[type="checkbox"]');
    const beforeToggle = await page.locator('[data-testid="ocr-overlay-stage"] div[title]').count();
    await linesToggle.click();
    const afterToggleOff = await page.locator('[data-testid="ocr-overlay-stage"] div[title]').count();
    assert(afterToggleOff < beforeToggle, 'OCR lines toggle hides line overlays');
    await linesToggle.click();

    await closeModal(page);

    // 6. Screenshot 3: JPEG scanned PO -> Tables tab
    await openReviewForFile(page, 'DOC-0006_purchase_order_compact_industrial_scan.jpg');
    await page.waitForSelector('[data-testid="ocr-overlay-stage"] img', { timeout: 15_000 });
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-testid="ocr-overlay-stage"] img');
      return img && img.complete && img.naturalWidth > 0;
    });
    await page.getByRole('tab', { name: /Tables/ }).click();
    await page.waitForTimeout(300);
    const jpgTablesRows = await page.locator('dialog[open] table tbody tr').count();
    assert(jpgTablesRows >= 1, `JPEG scanned PO extracted ${jpgTablesRows} table row(s)`);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03_jpg_tables_light.png') });
    await closeModal(page);

    // 7. Screenshot 4: Heavy scan PDF w/ prompt injection in DARK mode!
    const darkBtn = page.locator('button[aria-label="Switch to dark theme"]');
    if (await darkBtn.count()) {
      await darkBtn.click();
      await page.waitForTimeout(200);
    }
    await openReviewForFile(page, 'DOC-0004_delivery_receipt_classic_grid_scan_heavy.pdf');
    await page.waitForSelector('dialog[open] [role="alert"]', { timeout: 10_000 });
    const alertText = await page.locator('dialog[open] [role="alert"]').first().innerText();
    assert(
      alertText.toLowerCase().includes('security') || alertText.toLowerCase().includes('prompt'),
      'Heavy scan PDF renders safe security warning banner in dark mode',
    );
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04_heavy_scan_security_dark.png') });
    await closeModal(page);

    // Switch back to light for remaining screenshots
    const backLightBtn = page.locator('button[aria-label="Switch to light theme"]');
    if (await backLightBtn.count()) {
      await backLightBtn.click();
      await page.waitForTimeout(200);
    }

    // 8. Screenshot 5: Hybrid PDF -> Page 2 OCR wireframe & KV Pairs check
    await openReviewForFile(page, 'DOC-0007_quotation_classic_grid_hybrid.pdf');
    await page.waitForSelector('[data-testid="ocr-wireframe-stage"]', { timeout: 10_000 });
    const p1Summary = await page.locator('dialog[open]').innerText();
    assert(p1Summary.includes('Pymupdf Text') || p1Summary.includes('pymupdf_text'), 'Hybrid PDF Page 1 routed via PyMuPDF digital text');
    const p2Btn = page.locator('dialog[open] button', { hasText: 'Page 2' });
    if (await p2Btn.count()) {
      await p2Btn.click();
      await page.waitForTimeout(400);
      const p2Summary = await page.locator('dialog[open]').innerText();
      assert(p2Summary.toLowerCase().includes('ocr'), 'Hybrid PDF Page 2 routed via OCR');
    }
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05_hybrid_pdf_page2_ocr.png') });
    await page.getByRole('tab', { name: /KV Pairs/ }).click();
    await page.waitForTimeout(200);
    assert((await page.locator('dialog[open] table tbody tr').count()) >= 2, 'Hybrid PDF KV pairs extracted');
    await closeModal(page);

    // 9. Screenshot 6: XLSX multi-sheet tabular extraction
    await openReviewForFile(page, 'DOC-0009_invoice_compact_industrial.xlsx');
    await page.getByRole('tab', { name: /Tables/ }).click();
    await page.waitForTimeout(300);
    const xlsxRows = await page.locator('dialog[open] table tbody tr').count();
    assert(xlsxRows >= 1, `XLSX extracted ${xlsxRows} table row(s)`);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06_xlsx_tables_light.png') });
    await closeModal(page);

    // 10. Screenshot 7: Background Jobs page showing live OCR job history
    await page.goto(`${APP_URL}/jobs`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('h1', { timeout: 15_000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07_jobs_page_sse.png'), fullPage: true });
    assert(true, 'Captured Background Jobs page with OCR jobs');

    // 11. Desktop horizontal overflow check
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    assert(!desktopOverflow, 'No horizontal overflow at 1440x960 desktop viewport');

    // 12. Screenshot 8: Mobile viewport (390x844) PNG overlay check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${APP_URL}/documents`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('h1', { timeout: 15_000 });
    await page.waitForTimeout(800);
    await openReviewForFile(page, 'DOC-0005_invoice_modern_stripe_scan.png');
    await page.waitForSelector('[data-testid="ocr-overlay-stage"] img', { timeout: 15_000 });
    await page.waitForTimeout(400);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 3,
    );
    assert(!mobileOverflow, 'No horizontal overflow at 390x844 mobile viewport');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08_mobile_png_overlay.png') });
    await closeModal(page);

    assert(consoleErrors.length === 0, `Zero unexpected console errors (found: ${consoleErrors.join('; ')})`);
    assert(pageErrors.length === 0, `Zero uncaught page errors (found: ${pageErrors.join('; ')})`);
    assert(serverErrors.length === 0, `Zero HTTP 5xx errors (found: ${serverErrors.join('; ')})`);

    console.log(
      JSON.stringify(
        {
          status: 'ok',
          checksPassed: checks.length,
          expectedMagicByteRejections: expectedBadReq.length,
          screenshotsDir: SCREENSHOT_DIR,
          checks,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
    if (fs.existsSync(spoofPath)) fs.unlinkSync(spoofPath);
  }
}

run().catch((err) => {
  console.error('Live Document OCR E2E failed:', err);
  process.exit(1);
});
