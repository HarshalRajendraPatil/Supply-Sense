/**
 * Live end-to-end Playwright test for Phase C Chunk 2:
 * Upload -> S3 -> BullMQ -> FastAPI `/ocr-and-extract` -> Node Tenant Entity Resolver
 * -> MongoDB (`doc.ocr` + auto-filled `doc.extraction` + `doc.supplierId`)
 * -> SSE live refresh -> `DocumentReviewModal` opening straight onto PRE-FILLED Review Form
 * -> Manual override preservation & one-click "Re-run Auto-Fill" button.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEMO_DIR = path.join(ROOT, 'datasets/sample_documents/demo_org');
const SCREENSHOT_DIR = path.join(__dirname, 'artifacts/autofill');
const APP_URL = process.env.E2E_APP_URL || 'http://localhost:5173';
const EMAIL = process.env.E2E_EMAIL || 'procurement@supplysense.demo';
const PASSWORD = process.env.E2E_PASSWORD || 'Demo@1234';

function resolveChromePath() {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome/Chromium binary not found');
  return found;
}

async function login(page) {
  await page.goto(`${APP_URL}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 15_000 });
}

async function uploadThroughUi(page, filePath, docType) {
  await page.getByRole('button', { name: 'Upload Document' }).click();
  await page.waitForSelector('dialog[open]');
  await page.selectOption('#doc-type', docType);
  await page.setInputFiles('#doc-file', filePath);
  await page.getByRole('button', { name: 'Upload Securely' }).click();
  await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 25_000 });
}

async function filterTable(page, query) {
  const input = page.locator('input[placeholder*="Search file name"]');
  await input.fill(query);
  await page.waitForTimeout(700);
}

async function waitForAutoFilledRow(page, fileName, timeoutMs = 90_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const row = page.locator('table tbody tr', { hasText: fileName }).first();
    if ((await row.count()) > 0) {
      const txt = await row.innerText();
      if (txt.includes('Awaiting Review') && txt.includes('Auto-filled')) {
        return txt;
      }
    }
    await page.waitForTimeout(1000);
  }
  throw new Error(`Timed out waiting for Auto-filled row: ${fileName}`);
}

async function openReviewForFile(page, fileName) {
  await filterTable(page, fileName);
  const row = page.locator('table tbody tr', { hasText: fileName }).first();
  await row.waitFor({ state: 'visible', timeout: 10_000 });
  await row.getByRole('button', { name: /Review|View/ }).click();
  await page.waitForSelector('dialog[open]');
  await page.waitForTimeout(900);
}

async function closeModal(page) {
  const btn = page.locator('dialog[open] button[aria-label="Close dialog"]');
  if (await btn.count()) {
    await btn.click();
    await page.waitForTimeout(350);
  }
}

async function scrollDialogToBottom(page) {
  await page.evaluate(() => {
    const scroller = document.querySelector('dialog[open] > div:last-child');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  });
  await page.waitForTimeout(250);
}

async function run() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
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
  const pageErrors = [];
  const serverErrors = [];

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });

    await login(page);
    await page.goto(`${APP_URL}/documents`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Upload Document' }).waitFor({ state: 'visible', timeout: 15_000 });

    // Light mode first
    const lightBtn = page.locator('button[aria-label="Switch to light theme"]');
    if (await lightBtn.count()) {
      await lightBtn.click();
      await page.waitForTimeout(200);
    }

    // Skip re-uploading if already auto-filled from previous run? Better: use fresh upload or reuse helper!
    async function ensureUploaded(filePath, docType, fileName) {
      await filterTable(page, fileName);
      const row = page.locator('table tbody tr', { hasText: fileName }).first();
      if ((await row.count()) > 0) {
        const txt = await row.innerText();
        if (txt.includes('Awaiting Review') && txt.includes('Auto-filled')) {
          return txt;
        }
      }
      await uploadThroughUi(page, filePath, docType);
      await filterTable(page, fileName);
      return waitForAutoFilledRow(page, fileName);
    }

    // 1. Upload/verify Digital PDF Invoice (exact SKU + exact name w/o SKU + fuzzy description + PO link)
    const bharatRow = await ensureUploaded(path.join(DEMO_DIR, 'DEMO_INV_bharat_digital.pdf'), 'invoice', 'DEMO_INV_bharat_digital.pdf');
    assert(bharatRow.includes('Bharat Electronics Corp'), 'Documents list auto-populated SUPPLIER column for Bharat Electronics Corp');

    // 2. Upload/verify Scanned Tilted PNG Invoice
    const apexRow = await ensureUploaded(path.join(DEMO_DIR, 'DEMO_INV_apex_scanned.png'), 'invoice', 'DEMO_INV_apex_scanned.png');
    assert(apexRow.includes('Apex Industrial Components'), 'Scanned PNG auto-matched Apex Industrial Components in Documents list');

    // 3. Upload/verify Multi-Sheet XLSX Purchase Order
    const nordicRow = await ensureUploaded(path.join(DEMO_DIR, 'DEMO_PO_nordic_multisheet.xlsx'), 'purchase_order', 'DEMO_PO_nordic_multisheet.xlsx');
    assert(nordicRow.includes('Nordic Pack'), 'Multi-sheet XLSX PO auto-matched Nordic Pack & Safety Pvt Ltd');

    // Screenshot 1: Documents list showing Auto-filled badges & auto-matched Suppliers
    await filterTable(page, 'DEMO_');
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01_documents_list_autofill.png'), fullPage: true });

    // 4. Open Bharat Digital Invoice -> verify pre-filled Review & Approve Form opens BY DEFAULT!
    await openReviewForFile(page, 'DEMO_INV_bharat_digital.pdf');
    const formTabSelected = await page.getByRole('tab', { name: /Review & Approve Form/ }).getAttribute('aria-selected');
    assert(formTabSelected === 'true', 'Review modal opens straight onto Review & Approve Form');

    const supText = await page.locator('#ext-sup option:checked').innerText();
    const invNum = await page.locator('#ext-inv').inputValue();
    const invDate = await page.locator('#ext-date').inputValue();
    const terms = await page.locator('#ext-terms').inputValue();
    const taxId = await page.locator('#ext-taxid').inputValue();
    const cur = await page.locator('#ext-cur').inputValue();
    const poText = await page.locator('#ext-po option:checked').innerText();
    assert(supText.includes('Bharat Electronics Corp'), `Supplier auto-selected (${supText})`);
    assert(invNum === 'INV-DEMO-2026-8801', `Invoice # auto-filled (${invNum})`);
    assert(invDate === '2026-12-26', `Invoice date auto-filled (${invDate})`);
    assert(terms === 'Net 15', `Payment terms auto-filled (${terms})`);
    assert(taxId === '27AAACB1234F1Z5', `Supplier tax ID auto-filled (${taxId})`);
    assert(cur === 'INR', `Currency auto-filled (${cur})`);
    assert(poText.includes('PO-2026-101'), `Linked PO auto-matched (${poText})`);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02_invoice_autofill_top.png') });

    // Check all 3 line items (exact SKU, exact desc w/o SKU, fuzzy desc)
    const p0 = await page.locator('#ext-line-prod-0 option:checked').innerText();
    const p1 = await page.locator('#ext-line-prod-1 option:checked').innerText();
    const p2 = await page.locator('#ext-line-prod-2 option:checked').innerText();
    const q0 = await page.locator('#ext-line-qty-0').inputValue();
    const pr0 = await page.locator('#ext-line-price-0').inputValue();
    assert(p0.includes('PLC-IO-16CH'), `Line 1 matched by exact SKU (${p0})`);
    assert(q0 === '4' && Number(pr0) === 4650, `Line 1 qty/price auto-filled (${q0} @ ${pr0})`);
    assert(p1.includes('VAL-SOL-12'), `Line 2 matched by description with NO SKU (${p1})`);
    assert(p2.includes('BRG-6205-2RS'), `Line 3 matched by fuzzy description (${p2})`);
    await scrollDialogToBottom(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03_invoice_autofill_lines.png') });

    // 5. Verify human override persists & Re-run Auto-Fill restores OCR values
    await page.evaluate(() => {
      const scroller = document.querySelector('dialog[open] > div:last-child');
      if (scroller) scroller.scrollTop = 0;
    });
    await page.fill('#ext-terms', 'Net 45');
    await page.fill('#ext-line-qty-0', '5');
    await page.getByRole('button', { name: 'Save Draft' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 10_000 });
    await openReviewForFile(page, 'DEMO_INV_bharat_digital.pdf');
    assert((await page.locator('#ext-terms').inputValue()) === 'Net 45', 'Manual override persisted (Net 45)');
    assert((await page.locator('#ext-line-qty-0').inputValue()) === '5', 'Manual override persisted (qty 5)');
    // After Save Draft sets source='manual', button label reads 'Auto-Fill from OCR'
    await page.getByRole('button', { name: /Auto-Fill from OCR|Re-run Auto-Fill/ }).click();
    await page.waitForFunction(() => document.querySelector('#ext-terms')?.value === 'Net 15', null, { timeout: 15_000 });
    assert((await page.locator('#ext-line-qty-0').inputValue()) === '4', 'Re-run Auto-Fill restored OCR values from stored OCR (zero re-OCR)');
    await closeModal(page);

    // 6. Scanned PNG invoice in DARK mode
    const darkBtn = page.locator('button[aria-label="Switch to dark theme"]');
    if (await darkBtn.count()) {
      await darkBtn.click();
      await page.waitForTimeout(200);
    }
    await openReviewForFile(page, 'DEMO_INV_apex_scanned.png');
    const apexSup = await page.locator('#ext-sup option:checked').innerText();
    const apexInv = await page.locator('#ext-inv').inputValue();
    const apexP0 = await page.locator('#ext-line-prod-0 option:checked').innerText();
    const apexP1 = await page.locator('#ext-line-prod-1 option:checked').innerText();
    assert(apexSup.includes('Apex Industrial Components'), `Scanned PNG supplier auto-selected (${apexSup})`);
    assert(apexInv === 'INV-DEMO-2026-8802', `Scanned PNG invoice # auto-filled (${apexInv})`);
    assert(apexP0.includes('FAN-ENC-120') && apexP1.includes('REL-SSR-40A'), `Scanned PNG SKUs auto-matched (${apexP0} / ${apexP1})`);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04_scanned_png_autofill_dark.png') });
    await closeModal(page);

    // Switch back to Light mode
    const backLight = page.locator('button[aria-label="Switch to light theme"]');
    if (await backLight.count()) {
      await backLight.click();
      await page.waitForTimeout(200);
    }

    // 7. Multi-sheet XLSX Purchase Order
    await openReviewForFile(page, 'DEMO_PO_nordic_multisheet.xlsx');
    const nordicSup = await page.locator('#ext-sup option:checked').innerText();
    const nordicPo = await page.locator('#ext-inv').inputValue();
    const nordicProm = await page.locator('#ext-promised').inputValue();
    const nordicP0 = await page.locator('#ext-line-prod-0 option:checked').innerText();
    assert(nordicSup.includes('Nordic Pack'), `XLSX PO supplier auto-selected (${nordicSup})`);
    assert(nordicPo === 'PO-DEMO-2026-9901', `XLSX PO number auto-filled (${nordicPo})`);
    assert(nordicProm === '2027-01-05', `XLSX promised date auto-filled (${nordicProm})`);
    assert(nordicP0.includes('BOX-COR-L3'), `XLSX PO SKU auto-matched (${nordicP0})`);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05_xlsx_po_autofill.png') });
    await closeModal(page);

    // 8. One-click Auto-Fill on existing foreign/unmatched DOC-0005.png (shows graceful unmatched notice!)
    await openReviewForFile(page, 'DOC-0005_invoice_modern_stripe_scan.png');
    const autoFillBtn = page.getByRole('button', { name: /Auto-Fill from OCR|Re-run Auto-Fill/ });
    await autoFillBtn.click();
    await page.waitForFunction(() => (document.querySelector('#ext-inv')?.value || '').includes('INV-2024-S0005'), null, { timeout: 15_000 });
    const modalText = await page.locator('dialog[open]').innerText();
    assert(modalText.includes('not in suppliers yet') || modalText.includes('did not match'), 'Unmatched supplier shows clear non-blocking hint');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06_unmatched_fallback_autofill.png') });
    await closeModal(page);

    // 9. Mobile viewport (390x844) auto-fill modal
    await page.setViewportSize({ width: 390, height: 844 });
    await openReviewForFile(page, 'DEMO_INV_bharat_digital.pdf');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07_mobile_invoice_autofill.png') });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 3,
    );
    assert(!mobileOverflow, 'No horizontal overflow at 390x844 mobile viewport');
    await closeModal(page);

    assert(pageErrors.length === 0, `Zero page errors (found: ${pageErrors.join('; ')})`);
    assert(serverErrors.length === 0, `Zero HTTP 5xx errors (found: ${serverErrors.join('; ')})`);

    console.log(JSON.stringify({ status: 'ok', checksPassed: checks.length, checks }, null, 2));
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('Live Auto-Fill E2E failed:', err);
  process.exit(1);
});
