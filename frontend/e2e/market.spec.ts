import type { Page } from '@playwright/test';
import { bn } from '../src/i18n/bn';
import { a11yOn, englishOn } from './checks';
import {
  demoMarket,
  expect,
  go,
  RUN,
  signInAs,
  signOut,
  test,
} from './support';

/** Waits for the address to become `pattern` and gives its path. */
async function landedOn(page: Page, pattern: RegExp): Promise<string> {
  await page.waitForURL(pattern);
  return new URL(page.url()).pathname;
}

/** A 1×1 PNG: the photo of the buyer's deposit slip. */
const SLIP = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Latin digits for Bengali ones, as a person typing them would. */
const latin = (text: string) =>
  text.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));

/**
 * Crop through the whole exchange, every step on the screens: the site's
 * inspector checks a seller's crop and issues a QC, in Bengali; the
 * operator takes the crop in against it; the seller chooses For Sale and
 * sells it; a buyer, in Bengali, buys it, pays WeGro and sends proof;
 * Accounts accepts it on Buyer Payments; the buyer asks to collect from the
 * receipt the paid trade gave them; the operator hands
 * it over at the gate with their code. Each dialog and the pages around it
 * pass axe (and on the phone, 44 px targets), the Bengali ones show no
 * English, and neither trader ever sees who the other is.
 */
test('deposit, trade and collect: crop from a seller to a buyer and out of the gate', async ({
  page,
  errors,
}, info) => {
  void errors;
  // Six people sign in, paced under the limit.
  test.setTimeout(360_000);
  const phone = info.project.name === 'phone';
  const KG = 100;
  const market = await demoMarket(page);
  const problems: string[] = [];
  const check = async (where: string, bengali = false) => {
    problems.push(...(await a11yOn(page, where, phone)));
    if (bengali) problems.push(...(await englishOn(page, where)));
  };
  const main = page.getByRole('main');

  // Quality check: the site's inspector checks the crop the seller brought
  // and issues a QC, in Bengali.
  await signInAs(page, 'inspector', 'bn');
  await go(page, '/warehouse/quality-checks');
  await page.getByRole('button', { name: bn.qc.new }).click();
  const checking = page.getByRole('dialog');
  // An inspector of several sites picks this one.
  const siteField = checking.locator('#qc-site');
  if (await siteField.isVisible()) {
    await siteField.fill(market.siteName);
    await page
      .getByRole('option', { name: market.siteName, exact: true })
      .click();
  }
  await checking.getByLabel(bn.warehouse.sellerPhone).fill(market.sellerPhone);
  await checking
    .getByRole('button', { name: bn.warehouse.findSeller, exact: true })
    .click();
  await expect(
    checking.getByText(`${market.sellerName}-এর কিউসি।`),
  ).toBeVisible();
  // Named in Bengali, as the inspector reads it.
  await checking.locator('#qc-product').fill(market.productNameBn);
  await page
    .getByRole('option', { name: market.productNameBn, exact: true })
    .click();
  // Nothing found: within any limit.
  for (const measure of market.measures)
    await checking.locator(`#reading-${measure}`).fill('0');
  // The inspector's unit: the crop fills whole units of it.
  await checking.locator('#qc-unit').fill('50');
  await checking.locator('#qc-quantity').fill(String(KG));
  await check('new quality check dialog', true);
  await checking
    .getByRole('button', { name: bn.qc.issue, exact: true })
    .click();
  const qcPage = await landedOn(
    page,
    /\/warehouse\/quality-checks\/0x[0-9a-f]+$/,
  );
  await expect(main.getByText(bn.qc.status.issued).first()).toBeVisible();
  await check(`quality check ${qcPage}`, true);
  await signOut(page);

  // Intake: the operator takes the crop in against the QC the seller shows.
  await signInAs(page, 'warehouse');
  await go(page, '/warehouse');
  await page.getByRole('button', { name: 'Take In Crop' }).click();
  const intake = page.getByRole('dialog');
  await intake.getByLabel('Seller’s Mobile Number').fill(market.sellerPhone);
  await intake.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(
    intake.getByText(`Receipt for ${market.sellerName}.`),
  ).toBeVisible();
  const qcNumber = `QC-${qcPage.split('/').pop()!.slice(2, 10).toUpperCase()}`;
  await intake.getByRole('radio', { name: new RegExp(qcNumber) }).check();
  await check('take in crop dialog');
  await intake
    .getByRole('button', { name: 'Take In and Issue Receipt' })
    .click();
  const receipt = await landedOn(page, /\/warehouse\/receipts\/0x[0-9a-f]+$/);
  await expect(main.getByText('In Storage').first()).toBeVisible();
  await expect(main.getByRole('link', { name: qcNumber })).toBeVisible();
  await signOut(page);

  // Choice: the seller says the crop is for sale; until then it cannot be sold.
  await signInAs(page, 'seller');
  await go(page, receipt);
  await expect(main.getByText('Not Chosen').first()).toBeVisible();
  await main.getByRole('button', { name: 'Choose', exact: true }).click();
  const choice = page.getByRole('dialog');
  await choice.getByRole('radio', { name: /^For Sale/ }).check();
  await check('what is this crop for dialog');
  await choice.getByRole('button', { name: 'Save Choice' }).click();
  await expect(choice).toBeHidden();
  await expect(main.getByText('For Sale').first()).toBeVisible();

  // Trade: the seller sells the receipt at the day's price.
  await go(page, `/exchange/products/${market.product}`);
  await page.getByRole('button', { name: 'Sell', exact: true }).click();
  const ask = page.getByRole('dialog');
  await ask.locator('#order-receipt').click();
  // Listed by the start of its number.
  const number = receipt.split('/').pop()!.slice(0, 10);
  await page.getByRole('option', { name: new RegExp(`^${number}`) }).click();
  await ask.locator('#order-quantity').fill(String(KG));
  await ask.locator('#order-price').fill(market.price);
  await check('sell order dialog');
  await ask.getByRole('button', { name: 'Place Sell Order' }).click();
  const sell = await landedOn(page, /\/exchange\/orders\/[0-9a-f-]+$/);
  await signOut(page);

  // A buyer, in Bengali, bids the same: the two meet.
  await signInAs(page, 'buyer', 'bn');
  await go(page, `/exchange/products/${market.product}`);
  await page
    .getByRole('button', { name: bn.exchange.buy, exact: true })
    .click();
  const bid = page.getByRole('dialog');
  await bid.locator('#order-quantity').fill(String(KG));
  await bid.locator('#order-price').fill(market.price);
  // A bid holds no money: the buyer pays WeGro for each trade.
  await expect(bid.getByText(bn.exchange.placeText.bid)).toBeVisible();
  await check('buy order dialog', true);
  await bid
    .getByRole('button', { name: bn.exchange.confirm.bid, exact: true })
    .click();
  await landedOn(page, /\/exchange\/orders\/[0-9a-f-]+$/);
  const trade = main.locator('a[href^="/exchange/trades/"]').first();
  await expect(trade).toBeVisible({ timeout: 30_000 });
  await trade.click();
  const tradePath = await landedOn(page, /\/exchange\/trades\/\d+$/);
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
  // The buyer never learns who sold to them, and sees where to pay WeGro:
  // the crop is theirs only once Accounts confirms the payment.
  await expect(main).not.toContainText(market.sellerName);
  await expect(
    main.getByText(bn.exchange.tradeStatus.awaiting_payment).first(),
  ).toBeVisible();
  await expect(
    main.getByRole('link', { name: bn.exchange.theReceipt.buy, exact: true }),
  ).toHaveCount(0);
  await check('the trade, bought and waiting for payment', true);
  // The buyer pays the whole price in cash and sends a photo of the slip:
  // the deadline stands still while Accounts checks it.
  await main
    .getByRole('button', { name: bn.payments.paidInto })
    .first()
    .click();
  const proof = page.getByRole('dialog');
  await proof
    .getByRole('button', { name: bn.booking.method.cash, exact: true })
    .click();
  await proof
    .getByLabel(bn.booking.amount)
    .fill(String(KG * Number(market.price)));
  await proof.getByLabel(bn.booking.proof).setInputFiles({
    name: 'slip.png',
    mimeType: 'image/png',
    buffer: SLIP,
  });
  await check('payment proof dialog', true);
  await proof.getByRole('button', { name: bn.booking.submit }).click();
  await expect(proof).toBeHidden({ timeout: 30_000 });
  await expect(
    main.getByRole('heading', { name: bn.tradePay.proofs }),
  ).toBeVisible();
  await expect(
    main.getByText(bn.tradePay.status.pending).first(),
  ).toBeVisible();
  await signOut(page);

  // Accounts finds the proof on Buyer Payments and accepts it with the
  // statement's reference: it covers the price, so the trade is paid.
  await signInAs(page, 'accounts');
  await go(page, '/payments/buyer-payments');
  await main
    .getByPlaceholder('Buyer’s mobile number, NID or name')
    .fill(market.buyerName);
  await main.getByRole('button', { name: 'Find', exact: true }).click();
  const card = main
    .locator('article')
    .filter({ has: page.locator(`a[href="${tradePath}"]`) });
  await card.getByRole('button', { name: 'Accept', exact: true }).click();
  const accept = page.getByRole('dialog');
  await accept.getByLabel('Bank Reference').fill(`E2E-PAY-${RUN}`);
  await check('accept buyer payment dialog');
  await accept.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(accept).toBeHidden({ timeout: 30_000 });
  await go(page, tradePath);
  await expect(main.getByText('Paid', { exact: true }).first()).toBeVisible({
    timeout: 30_000,
  });
  await signOut(page);

  // Collect: the buyer opens the receipt the paid trade gave them and asks.
  await signInAs(page, 'buyer', 'bn');
  await go(page, tradePath);
  await main
    .getByRole('link', { name: bn.exchange.theReceipt.buy, exact: true })
    .click();
  const bought = await landedOn(page, /\/warehouse\/receipts\/0x[0-9a-f]+$/);
  expect(bought).not.toBe(receipt);
  await expect(main).not.toContainText(market.sellerName);
  await page
    .getByRole('button', { name: bn.collect.button, exact: true })
    .click();
  const collect = page.getByRole('dialog');
  await expect(collect.locator('#collect-quantity')).not.toHaveValue('');
  await check('collect dialog', true);
  await collect
    .getByRole('button', { name: bn.collect.ask, exact: true })
    .click();
  const collection = await landedOn(
    page,
    /\/warehouse\/collections\/[0-9a-f-]+$/,
  );
  await expect(main.getByText(bn.collect.status.requested)).toBeVisible();
  const code = latin(
    (await main.getByText(/^[\d০-৯]{6}$/).textContent())!.trim(),
  );
  await check(`the collection ${collection}`, true);
  await signOut(page);

  // The operator hands it all over at the gate, with the buyer's code.
  await signInAs(page, 'warehouse');
  await go(page, collection);
  await page.getByRole('button', { name: 'Hand Over' }).click();
  const hand = page.getByRole('dialog');
  await hand.getByLabel('Kilograms Handed Over').fill(String(KG));
  await hand.getByLabel('Gate Code').fill(code);
  await hand.getByLabel('What It Went Out On').fill(`Van ${RUN}`);
  await check('hand over dialog');
  await hand.getByRole('button', { name: 'Hand Over' }).click();
  await expect(
    page.getByText(`${KG} kg handed over and collected.`).first(),
  ).toBeVisible();
  await expect(main.getByText('Collected', { exact: true })).toBeVisible();
  await signOut(page);

  // The seller sees the sale, filled, and never who bought.
  await signInAs(page, 'seller');
  await go(page, sell);
  await expect(main.getByText('Filled', { exact: true }).first()).toBeVisible();
  const sold = main.locator('a[href^="/exchange/trades/"]').first();
  await sold.click();
  await landedOn(page, /\/exchange\/trades\/\d+$/);
  await expect(main.getByRole('heading', { level: 1 })).toContainText('sold');
  await expect(main).not.toContainText(market.buyerName);
  // What they are owed: the price less WeGro's 1%, still to pay.
  const payout = main.locator('article').filter({ hasText: 'Seller Payout' });
  await expect(payout.getByText('To Pay', { exact: true })).toBeVisible();
  const soldPath = new URL(page.url()).pathname;
  await signOut(page);

  // Accounts pays the seller into their verified bank account, from
  // Payments > Seller Payouts, with the transfer's reference.
  await signInAs(page, 'accounts');
  await go(page, '/payments/seller-payouts');
  await main
    .getByPlaceholder('Seller’s mobile number, NID or name')
    .fill(market.sellerPhone);
  await main.getByRole('button', { name: 'Find', exact: true }).click();
  const toPay = main
    .locator('article')
    .filter({ has: page.locator(`a[href="${soldPath}"]`) });
  await toPay.getByRole('button', { name: 'Pay Seller', exact: true }).click();
  const paying = page.getByRole('dialog');
  await paying.getByLabel('Bank Reference').fill(`E2E-OUT-${RUN}`);
  await check('pay seller dialog');
  await paying.getByRole('button', { name: 'Pay Seller', exact: true }).click();
  await expect(paying).toBeHidden({ timeout: 30_000 });
  await signOut(page);

  // The seller sees it paid.
  await signInAs(page, 'seller');
  await go(page, soldPath);
  await expect(
    main
      .locator('article')
      .filter({ hasText: 'Seller Payout' })
      .getByText('Paid', { exact: true }),
  ).toBeVisible({ timeout: 30_000 });

  expect(problems).toEqual([]);
});
