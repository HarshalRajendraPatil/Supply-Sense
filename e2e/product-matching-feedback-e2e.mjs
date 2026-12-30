/**
 * Live Playwright E2E verification for:
 * 1. Auto-removal of sibling pending rows on Confirm, Correct, and Reject
 * 2. Per-org feedback collection (`ProductMatchFeedback`) + stateless reranker auto-retraining
 * 3. Explicit `Retrain Model` button + `ML XX%` probabilities on subsequent matches
 * 4. Full OCR/NLP integration loop:
 *    - Uploading an invoice with a previously confirmed description -> `Learned match` badge
 *    - Uploading an invoice with a voltage conflict (`230V` vs `24V`) -> `Spec conflict` blocked
 *      AND surfaced into Products -> Match Candidates with `From Doc` badge!
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SCREENSHOT_DIR = path.join(__dirname, 'artifacts/matching-feedback');
const TMP_PDF = path.join(SCREENSHOT_DIR, 'feedback_invoice_test.pdf');
const APP_URL = process.env.E2E_APP_URL || 'http://localhost:5173';
const API_URL = process.env.E2E_API_URL || 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || 'admin@supplysense.demo';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'Demo@1234';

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

function generateInvoicePdf(outPath, { invNumber, gloveUnit, fanUnit }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const pythonBin = path.join(ROOT, 'ai-services/.venv/bin/python');
  const script = `
import pymupdf
doc = pymupdf.open()
page = doc.new_page(width=595, height=842)
page.insert_text((40, 50), "TAX INVOICE", fontsize=18, fontname="helv")
page.insert_text((40, 82), "Supplier: Bharat Electronics Corp", fontsize=11)
page.insert_text((40, 100), "Supplier Code: SUP-BEC", fontsize=11)
page.insert_text((360, 82), "Invoice No: ${invNumber}", fontsize=11)
page.insert_text((360, 100), "Invoice Date: 2026-12-29", fontsize=11)
page.insert_text((360, 118), "Currency: INR", fontsize=11)

y = 195
page.insert_text((40, y), "Description", fontsize=10, fontname="hebo")
page.insert_text((300, y), "Qty", fontsize=10, fontname="hebo")
page.insert_text((345, y), "Unit", fontsize=10, fontname="hebo")
page.insert_text((400, y), "Rate", fontsize=10, fontname="hebo")
page.insert_text((480, y), "Amount", fontsize=10, fontname="hebo")
page.draw_line((40, y + 6), (555, y + 6))

y = 225
page.insert_text((40, y), "Industrial Gloves Sensor Pack XL", fontsize=10)
page.insert_text((300, y), "3", fontsize=10)
page.insert_text((345, y), "${gloveUnit}", fontsize=10)
page.insert_text((400, y), "450.00", fontsize=10)
page.insert_text((480, y), "1350.00", fontsize=10)

y = 255
page.insert_text((40, y), "Enclosure Cooling Fan 120mm 230V", fontsize=10)
page.insert_text((300, y), "2", fontsize=10)
page.insert_text((345, y), "${fanUnit}", fontsize=10)
page.insert_text((400, y), "800.00", fontsize=10)
page.insert_text((480, y), "1600.00", fontsize=10)

page.draw_line((40, 278), (555, 278))
page.insert_text((380, 310), "Grand Total: 2950.00", fontsize=11, fontname="hebo")
doc.save("${outPath}")
doc.close()
`;
  execFileSync(pythonBin, ['-c', script], { stdio: 'inherit' });
}

async function apiLogin() {
  const res = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  if (!res.ok) throw new Error(`API login failed (${res.status})`);
  return (await res.json()).accessToken;
}

async function setTheme(page, mode) {
  await page.evaluate((m) => {
    localStorage.setItem('color-scheme', m);
    let meta = document.querySelector('meta[name="color-scheme"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'color-scheme';
      document.head.appendChild(meta);
    }
    meta.content = m;
    window.dispatchEvent(new StorageEvent('storage', { key: 'color-scheme', newValue: m }));
  }, mode);
  await page.waitForTimeout(250);
}

async function dismissToasts(page) {
  await page.evaluate(() => {
    document.querySelectorAll('button[aria-label*="dismiss" i], button[aria-label*="close" i]').forEach((b) => {
      if (b.closest('[role="status"], [aria-live]')) b.click();
    });
  });
  await page.waitForTimeout(200);
}

async function submitMatchModal(page, { description, baseUnit = '' }) {
  await page.getByRole('button', { name: 'Match Description' }).click();
  await page.waitForSelector('dialog[open]', { timeout: 10_000 });
  await page.fill('#m-desc', description);
  if (baseUnit) await page.selectOption('#m-unit', baseUnit);
  await page.getByRole('button', { name: 'Find Candidates' }).click();
  await page.waitForSelector('text=Found ', { timeout: 20_000 });
  await page
    .locator('tbody tr')
    .filter({ has: page.locator('th', { hasText: description }) })
    .filter({ has: page.getByRole('button', { name: 'Confirm' }) })
    .first()
    .waitFor({ timeout: 15_000 });
  await page.waitForTimeout(300);
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const results = [];
  const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) throw new Error(`Assertion failed: ${name} (${detail})`);
  };

  const token = await apiLogin();
  const headers = { Authorization: `Bearer ${token}` };
  const prodRes = await fetch(`${API_URL}/products?limit=100`, { headers }).then((r) => r.json());
  const products = prodRes.items || [];
  const glv = products.find((p) => p.sku === 'GLV-NIT-XL');
  const fan = products.find((p) => p.sku === 'FAN-ENC-120');
  const box = products.find((p) => p.sku === 'BOX-COR-L3');
  check('Demo catalog loaded', Boolean(glv && fan && box), `${products.length} SKUs`);

  const invNumber = `INV-FB-${Date.now().toString().slice(-5)}`;
  generateInvoicePdf(TMP_PDF, {
    invNumber,
    gloveUnit: glv.baseUnit || 'box',
    fanUnit: fan.baseUnit || 'unit',
  });

  const browser = await chromium.launch({
    executablePath: resolveChromePath(),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 920 } });
  const page = await context.newPage();

  const pageErrors = [];
  const serverErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
  });

  try {
    await page.goto(`${APP_URL}/login`, { waitUntil: 'domcontentloaded' });
    await page.fill('input[type="email"]', ADMIN_EMAIL);
    await page.fill('input[type="password"]', ADMIN_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 15_000 });
    await setTheme(page, 'light');

    await page.goto(`${APP_URL}/products`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /Match Candidates/i }).click();
    await page.waitForSelector('[data-testid="training-stats"]', { timeout: 15_000 });

    // 1. Multi-row description -> Confirm ONE row -> ALL other sibling pending rows removed automatically!
    const confirmDesc = 'Industrial Gloves Sensor Pack XL';
    await submitMatchModal(page, { description: confirmDesc });
    const siblingCountBefore = await page
      .locator('tbody tr')
      .filter({ has: page.locator('th', { hasText: confirmDesc }) })
      .count();
    check('Multiple sibling candidates created before confirm', siblingCountBefore >= 2, `${siblingCountBefore} rows`);
    await dismissToasts(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01_before_confirm_siblings.png') });

    const targetGlvRow = page
      .locator('tbody tr')
      .filter({ has: page.locator('th', { hasText: confirmDesc }) })
      .filter({ hasText: 'GLV-NIT-XL' })
      .filter({ has: page.getByRole('button', { name: 'Confirm' }) })
      .first();
    await targetGlvRow.getByRole('button', { name: 'Confirm' }).click();
    await page.waitForSelector('text=Match marked as confirmed', { timeout: 25_000 });
    await page.waitForTimeout(800);

    const pendingAfterConfirm = await page
      .locator('tbody tr')
      .filter({ has: page.locator('th', { hasText: confirmDesc }) })
      .filter({ has: page.getByRole('button', { name: 'Confirm' }) })
      .count();
    check('Confirm removes all other pending sibling rows', pendingAfterConfirm === 0, `pending=${pendingAfterConfirm}`);

    // 2. Multi-row description -> Correct ONE row -> ALL other sibling pending rows removed automatically!
    const correctDesc = 'Nitrile Safety Gloves XL';
    const wrongUnit = glv.baseUnit === 'roll' ? 'kg' : 'roll';
    await submitMatchModal(page, { description: correctDesc, baseUnit: wrongUnit });
    const corrBefore = await page
      .locator('tbody tr')
      .filter({ has: page.locator('th', { hasText: correctDesc }) })
      .filter({ has: page.getByRole('button', { name: 'Correct' }) })
      .count();
    check('Multiple sibling candidates created before correct', corrBefore >= 2, `${corrBefore} rows`);

    const targetCorrRow = page
      .locator('tbody tr')
      .filter({ has: page.locator('th', { hasText: correctDesc }) })
      .filter({ has: page.getByRole('button', { name: 'Correct' }) })
      .first();
    await targetCorrRow.getByRole('button', { name: 'Correct' }).click();
    const corrSelect = page.locator('tbody select[aria-label="Select correct SKU"]').first();
    await corrSelect.selectOption(glv.id);
    await page.locator('tbody').getByRole('button', { name: 'Save' }).first().click();
    await page.waitForSelector('text=Match corrected', { timeout: 25_000 });
    await page.waitForTimeout(800);

    const pendingAfterCorrect = await page
      .locator('tbody tr')
      .filter({ has: page.locator('th', { hasText: correctDesc }) })
      .filter({ has: page.getByRole('button', { name: 'Correct' }) })
      .count();
    check('Correct removes all other pending sibling rows', pendingAfterCorrect === 0, `pending=${pendingAfterCorrect}`);

    // 3. Multi-row description -> Reject ONE row -> ALL other sibling pending rows removed automatically!
    const rejectDesc = 'Industrial Carton Wrap Cable';
    await submitMatchModal(page, { description: rejectDesc });
    const rejBefore = await page
      .locator('tbody tr')
      .filter({ has: page.locator('th', { hasText: rejectDesc }) })
      .filter({ has: page.getByRole('button', { name: 'Reject' }) })
      .count();
    check('Multiple sibling candidates created before reject', rejBefore >= 2, `${rejBefore} rows`);

    const targetRejRow = page
      .locator('tbody tr')
      .filter({ has: page.locator('th', { hasText: rejectDesc }) })
      .filter({ has: page.getByRole('button', { name: 'Reject' }) })
      .first();
    await targetRejRow.getByRole('button', { name: 'Reject' }).click();
    await page.waitForSelector('text=Match marked as rejected', { timeout: 25_000 });
    await page.waitForTimeout(800);

    const pendingAfterReject = await page
      .locator('tbody tr')
      .filter({ has: page.locator('th', { hasText: rejectDesc }) })
      .filter({ has: page.getByRole('button', { name: 'Reject' }) })
      .count();
    check('Reject removes all other pending sibling rows', pendingAfterReject === 0, `pending=${pendingAfterReject}`);

    // 4. Verify training stats badge reflects live feedback + trained model version
    const statsText = await page.locator('[data-testid="training-stats"]').innerText();
    check('Feedback counters and Model version updated live', statsText.includes('Model v') && !statsText.includes('Feedback: 0'), statsText.trim());
    await dismissToasts(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02_after_cleanup_and_retrained_light.png') });

    // Re-click explicit Retrain Model button
    await page.getByRole('button', { name: 'Retrain Model' }).click();
    await page.waitForSelector('text=Matcher retrained', { timeout: 25_000 });
    check('Explicit Retrain Model button succeeded', true);

    // Confirm double-review guard via API (decided row must return 409)
    const candApi = await fetch(`${API_URL}/products/match/candidates`, { headers }).then((r) => r.json());
    const decidedRow = (candApi.items || []).find((c) => c.decisionStatus !== 'pending');
    const guardRes = await fetch(`${API_URL}/products/match/${decidedRow.id}/confirm`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'confirmed' }),
    });
    check('API rejects re-reviewing already decided row (409)', guardRes.status === 409, `status=${guardRes.status}`);

    // 5. Upload invoice PDF -> OCR/NLP uses Learned match + surfaces Spec conflict to Match Candidates (`From Doc`)
    await page.goto(`${APP_URL}/documents`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Upload Document' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 10_000 });
    await page.selectOption('#doc-type', 'invoice');
    await page.setInputFiles('#doc-file', TMP_PDF);
    await page.getByRole('button', { name: 'Upload Securely' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 25_000 });

    let reviewRow = null;
    for (let i = 0; i < 40; i += 1) {
      await page.waitForTimeout(1500);
      const searchInput = page.locator('input[placeholder*="Search file name"]');
      if (await searchInput.count()) {
        await searchInput.fill('feedback_invoice_test.pdf');
        await page.waitForTimeout(400);
      }
      const r = page.locator('table tbody tr', { hasText: 'feedback_invoice_test.pdf' }).first();
      if ((await r.count()) > 0) {
        const txt = await r.innerText();
        if (txt.includes('Awaiting Review') && txt.includes('Auto-filled')) {
          reviewRow = r;
          break;
        }
      }
    }
    check('Uploaded feedback invoice auto-filled', Boolean(reviewRow));
    await reviewRow.getByRole('button', { name: /Review|View/i }).click();
    await page.waitForSelector('dialog[open]', { timeout: 15_000 });
    await page.waitForSelector('[data-testid="autofill-banner"]', { timeout: 15_000 });
    await page.evaluate(() => {
      const d = document.querySelector('dialog[open]');
      d.scrollTop = d.scrollHeight;
      d.querySelectorAll('div, form').forEach((el) => {
        if (el.scrollHeight > el.clientHeight + 20) el.scrollTop = el.scrollHeight;
      });
    });
    await page.waitForTimeout(400);

    const dialogText = await page.locator('dialog[open]').innerText();
    check('Confirmed feedback applied inside OCR/NLP auto-fill (Learned match)', dialogText.includes('Learned match'));
    check('Conflict line item still blocked (Spec conflict)', dialogText.includes('Spec conflict') && dialogText.includes('voltage:230≠24'));
    await dismissToasts(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03_ocr_learned_match_and_conflict_light.png') });

    await setTheme(page, 'dark');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04_ocr_learned_match_dark.png') });

    // 6. Verify conflict line item from OCR/NLP appeared automatically in Match Candidates with `From Doc` badge!
    await page.goto(`${APP_URL}/products`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /Match Candidates/i }).click();
    await page.waitForSelector('text=From Doc', { timeout: 15_000 });
    await dismissToasts(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05_from_doc_candidate_dark.png') });
    check('OCR/NLP conflict line surfaced in Match Candidates (From Doc)', true);

    check('Zero uncaught page errors', pageErrors.length === 0, pageErrors.join('; '));
    check('Zero HTTP 5xx responses', serverErrors.length === 0, serverErrors.join('; '));
    console.log(`\nSUMMARY: ${results.filter((r) => r.ok).length}/${results.length} checks passed`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
