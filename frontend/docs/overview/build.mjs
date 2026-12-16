/**
 * Builds Commodity-Exchange-Platform-Overview.pdf (at the repository's root)
 * from overview.html, printed to A4 by Chromium.
 *
 *   npm run overview               the PDF, from the screenshots in shots/
 *   npm run overview -- --shots    first takes the screenshots again
 *
 * Screenshots need the dev stack running with the sample data (`npm run dev`
 * at the root, DEMO_MODE on): the public price pages, and the demo seller's
 * sell order, dashboard and receipt, on a computer and, in Bangla, on a phone;
 * and the sample partner bank's waiting loan application, as the demo lender
 * sees it. The demo accounts are left in English, as the tests expect.
 */
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = join(HERE, 'shots');
const PDF =
  process.env.OVERVIEW_PDF ??
  resolve(HERE, '..', '..', '..', 'Commodity-Exchange-Platform-Overview.pdf');
const APP = process.env.OVERVIEW_APP ?? 'http://localhost:5173';

const browser = await chromium.launch();
try {
  if (process.argv.includes('--shots')) await screenshots();
  const page = await browser.newPage();
  await page.goto(`file://${join(HERE, 'overview.html')}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
  await page.pdf({ path: PDF, format: 'A4', printBackground: true, preferCSSPageSize: true });
  console.log(`Written: ${PDF}`);
} finally {
  await browser.close();
}

async function screenshots() {
  mkdirSync(SHOTS, { recursive: true });
  const shot = (page, name) =>
    page.screenshot({ path: join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 82 });
  const settle = async (page) => {
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(800);
  };

  // A computer, signed out: the public price pages.
  const desktop = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1.5,
  });
  const pub = await desktop.newPage();
  await pub.goto(`${APP}/prices`);
  await language(pub, 'en');
  await pub.locator('main article a[href^="/prices/"]').first().waitFor();
  await settle(pub);
  await shot(pub, 'prices');
  // A product with trades (maize has the sample market's price jump); the
  // chart opens on three months, the sample market's ninety days.
  const code = process.env.OVERVIEW_PRODUCT ?? 'MAIZE-BOG';
  await pub.locator(`main article a[href="/prices/${code}"]`).first().click();
  const chart = pub.locator('main figure').first();
  await chart.locator('svg').first().waitFor();
  await chart.scrollIntoViewIfNeeded();
  await settle(pub);
  await shot(pub, 'chart');

  // The demo seller (the demo buyer's money and crop are used up by the
  // end-to-end tests): a sell order on that product, their dashboard, and a
  // receipt in storage with the Collect card (the gate code goes by SMS).
  const seller = await desktop.newPage();
  await signIn(seller, 'Seller');
  await language(seller, 'en');
  const book = await (await seller.request.get(`${APP}/api/products/${code}/book`)).json();
  await seller.goto(`${APP}/exchange/products/${code}`);
  await settle(seller);
  await seller.getByRole('button', { name: 'Sell', exact: true }).click();
  const dialog = seller.getByRole('dialog');
  // A single receipt is picked already.
  if (!(await dialog.locator('#order-receipt').innerText()).includes('kg')) {
    await dialog.locator('#order-receipt').click();
    await seller.getByRole('option').first().click();
  }
  await dialog.locator('#order-quantity').fill('100');
  await dialog.locator('#order-price').fill(book.data.referencePrice);
  await dialog.getByText('You are selling').waitFor();
  await settle(seller);
  await shot(seller, 'sell');
  await seller.keyboard.press('Escape');
  await seller.goto(`${APP}/dashboard`);
  await settle(seller);
  await shot(seller, 'dashboard');
  // The first For Sale receipt with crop free to collect (the end-to-end
  // tests leave loan receipts and collections under way).
  await seller.goto(`${APP}/warehouse?tab=issued`);
  await seller.locator('main a[href^="/warehouse/receipts/"]').first().waitFor();
  const receipts = await seller
    .locator('main a[href^="/warehouse/receipts/"]')
    .evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute('href')))]);
  const collect = seller.getByText('Whoever collects gets a code by SMS');
  for (const href of receipts) {
    await seller.goto(`${APP}${href}`);
    await settle(seller);
    if (await collect.count()) break;
  }
  await collect.scrollIntoViewIfNeeded();
  await settle(seller);
  await shot(seller, 'receipt');

  await desktop.close();

  // The demo lender, at the sample partner bank: its waiting application.
  const bank = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1.5,
  });
  const lender = await bank.newPage();
  await signIn(lender, 'Lender');
  await language(lender, 'en');
  await lender.goto(`${APP}/loans`);
  await lender.locator('main article a[href^="/loans/"]').first().click();
  await lender.getByRole('button', { name: 'Approve Loan' }).first().waitFor();
  await settle(lender);
  await shot(lender, 'loan');
  await bank.close();

  // A phone, in Bangla: the demo seller's dashboard.
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const mobile = await phone.newPage();
  await signIn(mobile, 'Seller');
  await language(mobile, 'bn');
  await mobile.goto(`${APP}/dashboard`);
  await settle(mobile);
  await shot(mobile, 'phone-bn');
  // The account remembers its language: leave it in English.
  await language(mobile, 'en');
  await phone.close();
  console.log(`Screenshots in ${SHOTS}`);
}

async function signIn(page, role) {
  await page.goto(`${APP}/sign-in`);
  await language(page, 'en');
  await page.getByRole('tab', { name: 'Demo' }).click();
  await page.getByRole('button', { name: new RegExp(`^${role}\\b`) }).first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 });
}

/** The language switch in the top bar, pressed only if it is not already. */
async function language(page, lang) {
  const button = page
    .getByRole('button', { name: lang === 'bn' ? /^বাংলা$/ : /^EN\b/ })
    .first();
  await button.waitFor();
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  await page.waitForFunction((l) => document.documentElement.lang === l, lang);
}
