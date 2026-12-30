/**
 * Live Playwright E2E verification for Phase C Chunk 3: Hybrid Product Matching (`all-MiniLM-L6-v2`).
 *
 * Tests end-to-end against live Vite (:5173), API (:4000), BullMQ Worker, MongoDB Atlas,
 * Redis Cloud, and FastAPI (:8001):
 * 1. Match Candidates tab engine badge + `Sync Embeddings` backfill -> 100% coverage
 * 2. Synonym / paraphrase matching with zero SKU & pack alias `[Pk/10]` detection
 * 3. Hard-negative conflict vetoes (model conflict, unit conflict, voltage conflict)
 * 4. Human review actions: Confirm, Reject, and inline Correct SKU override (Dark Mode)
 * 5. Document Upload -> live BullMQ OCR+NLP -> Semantic MiniLM auto-fill (`Semantic match`
 *    badge on paraphrase line + `Spec conflict` blocked auto-link on 230V vs 24V line)
 * 6. Mobile (390x844) layout sanity check + zero page errors / HTTP 5xx.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SCREENSHOT_DIR = path.join(__dirname, 'artifacts/product-matching');
const TMP_PDF = path.join(__dirname, 'artifacts/product-matching/semantic_invoice_test.pdf');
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

function generateSemanticInvoicePdf(outPath, { invNumber, gloveUnit, fanUnit, fanPrice }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const pythonBin = path.join(ROOT, 'ai-services/.venv/bin/python');
  const script = `
import pymupdf
doc = pymupdf.open()
page = doc.new_page(width=595, height=842)
page.insert_text((40, 50), "TAX INVOICE", fontsize=18, fontname="helv")
page.insert_text((40, 82), "Supplier: Bharat Electronics Corp", fontsize=11)
page.insert_text((40, 100), "Supplier Code: SUP-BEC", fontsize=11)
page.insert_text((40, 118), "GSTIN: 27AABCB1234C1Z5", fontsize=11)
page.insert_text((360, 82), "Invoice No: ${invNumber}", fontsize=11)
page.insert_text((360, 100), "Invoice Date: 2026-12-29", fontsize=11)
page.insert_text((360, 118), "Currency: INR", fontsize=11)
page.insert_text((360, 136), "Payment Terms: Net 30", fontsize=11)

# Table header
y = 200
page.insert_text((40, y), "Description", fontsize=10, fontname="hebo")
page.insert_text((300, y), "Qty", fontsize=10, fontname="hebo")
page.insert_text((345, y), "Unit", fontsize=10, fontname="hebo")
page.insert_text((400, y), "Rate", fontsize=10, fontname="hebo")
page.insert_text((480, y), "Amount", fontsize=10, fontname="hebo")
page.draw_line((40, y + 6), (555, y + 6))

# Line 1: pure semantic paraphrase with NO SKU!
y = 228
page.insert_text((40, y), "Rubber Hand Protection Gloves XL", fontsize=10)
page.insert_text((300, y), "4", fontsize=10)
page.insert_text((345, y), "${gloveUnit}", fontsize=10)
page.insert_text((400, y), "450.00", fontsize=10)
page.insert_text((480, y), "1800.00", fontsize=10)

# Line 2: critical numeric voltage conflict (230V vs catalog 24V)!
y = 258
page.insert_text((40, y), "Enclosure Cooling Fan 120mm 230V", fontsize=10)
page.insert_text((300, y), "2", fontsize=10)
page.insert_text((345, y), "${fanUnit}", fontsize=10)
page.insert_text((400, y), "${fanPrice}.00", fontsize=10)
page.insert_text((480, y), "${fanPrice * 2}.00", fontsize=10)

page.draw_line((40, 280), (555, 280))
page.insert_text((380, 310), "Subtotal: ${1800 + fanPrice * 2}.00", fontsize=10)
page.insert_text((380, 330), "Grand Total: ${1800 + fanPrice * 2}.00", fontsize=11, fontname="hebo")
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
  await page.waitForTimeout(250);
}

async function submitMatchModal(page, { description, brand = '', modelNumber = '', baseUnit = '', packQuantity = '' }) {
  await page.getByRole('button', { name: 'Match Description' }).click();
  await page.fill('#m-desc', description);
  if (brand) await page.fill('#m-brand', brand);
  if (modelNumber) await page.fill('#m-model', modelNumber);
  if (baseUnit) await page.selectOption('#m-unit', baseUnit);
  if (packQuantity) await page.fill('#m-pack', String(packQuantity));
  await page.getByRole('button', { name: 'Find Candidates' }).click();
  await page.waitForSelector('text=Found ', { timeout: 20_000 });
  await page.waitForTimeout(700);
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
  const box = products.find((p) => p.sku === 'BOX-COR-L3');
  const fan = products.find((p) => p.sku === 'FAN-ENC-120');
  const tmp = products.find((p) => p.sku === 'SEN-TMP-220');
  check('Demo catalog loaded', products.length >= 10 && Boolean(glv && fan && tmp), `${products.length} active SKUs`);

  const invNumber = `INV-SEM-${Date.now().toString().slice(-5)}`;
  generateSemanticInvoicePdf(TMP_PDF, {
    invNumber,
    gloveUnit: glv.baseUnit || 'box',
    fanUnit: fan.baseUnit || 'unit',
    fanPrice: 800,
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
    // Login
    await page.goto(`${APP_URL}/login`, { waitUntil: 'domcontentloaded' });
    await page.fill('input[type="email"]', ADMIN_EMAIL);
    await page.fill('input[type="password"]', ADMIN_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 15_000 });
    await setTheme(page, 'light');

    // 1. Navigate to Products -> Match Candidates -> Sync Embeddings
    await page.goto(`${APP_URL}/products`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /Match Candidates/i }).click();
    await page.waitForSelector('text=all-MiniLM-L6-v2 Hybrid', { timeout: 15_000 });
    check('Match Candidates shows all-MiniLM-L6-v2 Hybrid badge', true);

    await page.getByRole('button', { name: 'Sync Embeddings' }).click();
    await page.waitForSelector('text=Synced ', { timeout: 30_000 });
    await page.waitForTimeout(600);
    const coverageText = await page.locator('[data-testid="embedding-coverage"]').textContent();
    check('Sync Embeddings achieves 100% coverage', coverageText.includes('(100%)'), coverageText.trim());
    await dismissToasts(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01_embeddings_synced_light.png'), fullPage: false });

    // 2. Synonym / paraphrase + pack alias
    await submitMatchModal(page, {
      description: 'Rubber Hand Protection Gloves XL',
      baseUnit: glv.baseUnit || 'box',
    });
    const glvRow = page.locator('tbody tr').filter({ hasText: 'Rubber Hand Protection Gloves XL' }).filter({ hasText: 'GLV-NIT-XL' }).first();
    await glvRow.waitFor({ timeout: 10_000 });
    check('Synonym query matches GLV-NIT-XL semantically', (await glvRow.textContent()).includes('%'));

    if (box) {
      await submitMatchModal(page, {
        description: 'Corrugated Shipping Carton 5-Ply [Pk/10]',
        baseUnit: box.baseUnit || 'pack',
      });
      const boxRow = page.locator('tbody tr').filter({ hasText: 'Corrugated Shipping Carton 5-Ply [Pk/10]' }).filter({ hasText: 'BOX-COR-L3' }).first();
      await boxRow.waitFor({ timeout: 10_000 });
      check('Pack alias detects Pack ×10 tag', (await boxRow.textContent()).includes('Pack ×10'));
    }
    await dismissToasts(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02_semantic_matches_and_pack_alias.png'), fullPage: false });

    // 3. Hard-negative conflict vetoes (voltage, unit, model)
    await submitMatchModal(page, {
      description: 'Enclosure Cooling Fan 120mm 230V',
      baseUnit: fan.baseUnit || 'unit',
    });
    const voltRow = page.locator('tbody tr').filter({ hasText: 'Enclosure Cooling Fan 120mm 230V' }).filter({ hasText: 'FAN-ENC-120' }).first();
    await voltRow.waitFor({ timeout: 10_000 });
    const voltText = await voltRow.textContent();
    check('Voltage conflict (230V vs 24V) vetoed', voltText.includes('Conflict') && !voltText.includes('High'), voltText.slice(0, 120));

    const wrongUnit = glv.baseUnit === 'roll' ? 'kg' : 'roll';
    await submitMatchModal(page, {
      description: 'Nitrile Safety Gloves XL',
      baseUnit: wrongUnit,
    });
    const unitRow = page.locator('tbody tr').filter({ hasText: 'Nitrile Safety Gloves XL' }).filter({ hasText: 'GLV-NIT-XL' }).first();
    await unitRow.waitFor({ timeout: 10_000 });
    const unitText = await unitRow.textContent();
    check('Unit conflict vetoed', unitText.includes('Unit conflict') && unitText.includes('Conflict'), unitText.slice(0, 120));

    if (tmp?.modelNumber) {
      await submitMatchModal(page, {
        description: tmp.canonicalName,
        modelNumber: 'ZZ-WRONG999',
        baseUnit: tmp.baseUnit || 'pcs',
      });
      const modRow = page
        .locator('tbody tr')
        .filter({ has: page.locator('th', { hasText: tmp.canonicalName }) })
        .filter({ hasText: 'SEN-TMP-220' })
        .first();
      await modRow.waitFor({ timeout: 10_000 });
      const modText = await modRow.textContent();
      check('Model conflict vetoed', modText.includes('Model conflict') && modText.includes('Conflict'), modText.slice(0, 120));
    }
    await dismissToasts(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03_hard_negative_conflicts_vetoed.png'), fullPage: false });

    // 4. Human review decisions (Confirm, Reject, Correct) + Dark Mode screenshot
    const confirmTarget = page.locator('tbody tr').filter({ hasText: 'Rubber Hand Protection Gloves XL' }).filter({ hasText: 'GLV-NIT-XL' }).first();
    const confirmBtn = confirmTarget.getByRole('button', { name: 'Confirm' });
    await confirmBtn.waitFor({ timeout: 5000 });
    await confirmBtn.click();
    await page.waitForSelector('text=Match marked as confirmed', { timeout: 10_000 });
    check('Confirm match decision persisted', true);

    const rejectTarget = page.locator('tbody tr').filter({ hasText: 'Enclosure Cooling Fan 120mm 230V' }).filter({ hasText: 'FAN-ENC-120' }).first();
    const voltRejectBtn = rejectTarget.getByRole('button', { name: 'Reject' });
    await voltRejectBtn.waitFor({ timeout: 5000 });
    await voltRejectBtn.click();
    await page.waitForSelector('text=Match marked as rejected', { timeout: 10_000 });
    check('Reject conflict decision persisted', true);

    const correctTarget = page.locator('tbody tr').filter({ hasText: 'Nitrile Safety Gloves XL' }).filter({ hasText: 'GLV-NIT-XL' }).first();
    const correctBtn = correctTarget.getByRole('button', { name: 'Correct' });
    await correctBtn.waitFor({ timeout: 5000 });
    await correctBtn.click();
    await correctTarget.locator('select[aria-label="Select correct SKU"]').selectOption(fan.id);
    await correctTarget.getByRole('button', { name: 'Save' }).click();
    await page.waitForSelector('text=Match corrected and recorded', { timeout: 10_000 });
    check('Inline Correct SKU decision persisted', true);

    await dismissToasts(page);
    await setTheme(page, 'dark');
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04_match_review_decisions_dark.png'), fullPage: false });

    // 5. Document Upload -> live BullMQ OCR+NLP -> Semantic MiniLM Auto-Fill & Spec Conflict Block
    await setTheme(page, 'light');
    await page.goto(`${APP_URL}/documents`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Upload Document' }).click();
    await page.waitForSelector('dialog[open]', { timeout: 10_000 });
    await page.selectOption('#doc-type', 'invoice');
    await page.setInputFiles('#doc-file', TMP_PDF);
    await page.getByRole('button', { name: 'Upload Securely' }).click();
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 25_000 });

    // Wait for BullMQ worker OCR + semantic entity resolution to reach Awaiting Review
    let reviewRow = null;
    for (let i = 0; i < 40; i += 1) {
      await page.waitForTimeout(1500);
      const input = page.locator('input[placeholder*="Search file name"]');
      if (await input.count()) {
        await input.fill('semantic_invoice_test.pdf');
        await page.waitForTimeout(400);
      }
      const candidateRow = page.locator('table tbody tr', { hasText: 'semantic_invoice_test.pdf' }).first();
      if ((await candidateRow.count()) > 0) {
        const txt = await candidateRow.innerText();
        if (txt.includes('Awaiting Review') && txt.includes('Auto-filled')) {
          reviewRow = candidateRow;
          break;
        }
      }
    }
    check('Uploaded invoice processed to Awaiting Review', Boolean(reviewRow));
    await reviewRow.getByRole('button', { name: /Review|View/i }).click();
    await page.waitForSelector('dialog[open]', { timeout: 15_000 });
    await page.waitForSelector('[data-testid="autofill-banner"]', { timeout: 15_000 });
    await page.waitForTimeout(700);

    const modalText = await page.locator('dialog[open]').innerText();
    check('Invoice supplier SUP-BEC auto-matched', modalText.includes('Bharat Electronics') || modalText.includes('SUP-BEC'));
    check('Paraphrase line auto-linked with Semantic match badge', modalText.includes('Semantic match'), invNumber);
    check('230V vs 24V line blocked with Spec conflict badge', modalText.includes('Spec conflict') && modalText.includes('voltage:230≠24'));

    await dismissToasts(page);
    // Scroll the dialog directly to the Line Items section so both badges are crisp & visible
    await page.locator('dialog[open]').getByText('Semantic match').first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05_document_semantic_autofill_light.png'), fullPage: false });
    await setTheme(page, 'dark');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06_document_semantic_autofill_dark.png'), fullPage: false });

    // 6. Mobile viewport (390x844) overflow check on Match Candidates
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${APP_URL}/products`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /Match Candidates/i }).click();
    await page.waitForSelector('[data-testid="embedding-coverage"]', { timeout: 15_000 });
    await page.waitForTimeout(400);
    const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 4);
    check('Mobile 390x844 has no page-level horizontal overflow', !hasOverflow);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07_mobile_match_candidates_dark.png'), fullPage: false });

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
