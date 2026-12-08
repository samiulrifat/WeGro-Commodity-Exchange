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

/** Latin digits for Bengali ones, as a person typing them would. */
const latin = (text: string) =>
  text.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));

/**
 * Crop through the whole exchange, every step on the screens: the operator
 * records a seller's intake; the site's inspector confirms it, in Bengali;
 * the seller puts it up for sale; a buyer, in Bengali, buys it; the buyer
 * asks to collect from the receipt the trade gave them; the operator hands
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
  const market = await demoMarket(page, KG);
  const problems: string[] = [];
  const check = async (where: string, bengali = false) => {
    problems.push(...(await a11yOn(page, where, phone)));
    if (bengali) problems.push(...(await englishOn(page, where)));
  };
  const main = page.getByRole('main');

  // Deposit: the operator records the crop the seller brought.
  await signInAs(page, 'warehouse');
  await go(page, '/warehouse');
  await page.getByRole('button', { name: 'Record Intake' }).click();
  const intake = page.getByRole('dialog');
  await intake.getByLabel('Seller’s Mobile Number').fill(market.sellerPhone);
  await intake.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(
    intake.getByText(`Receipt for ${market.sellerName}.`),
  ).toBeVisible();
  await intake.locator('#receipt-product').fill(market.productName);
  await page
    .getByRole('option', { name: market.productName, exact: true })
    .click();
  // Nothing found: within any limit.
  for (const measure of market.measures)
    await intake.locator(`#reading-${measure}`).fill('0');
  await intake.locator('#receipt-quantity').fill(String(KG));
  await intake.locator('#receipt-bay').fill(`E2E ${RUN}`);
  await check('record intake dialog');
  await intake.getByRole('button', { name: 'Record Intake' }).click();
  const receipt = await landedOn(page, /\/warehouse\/receipts\/0x[0-9a-f]+$/);
  await expect(main.getByText('Awaiting Inspection').first()).toBeVisible();
  await signOut(page);

  // The site's inspector checks the crop and confirms it, in Bengali.
  await signInAs(page, 'inspector', 'bn');
  await go(page, receipt);
  const confirm = page.getByRole('button', {
    name: bn.warehouse.decision.intake.confirm,
  });
  await expect(confirm).toBeVisible();
  await check(`intake to inspect ${receipt}`, true);
  await confirm.click();
  await expect(
    page.getByText(bn.warehouse.decision.intake.confirmed).first(),
  ).toBeVisible();
  await expect(confirm).toBeHidden();
  await signOut(page);

  // Trade: the seller puts the receipt up for sale at the day's price.
  await signInAs(page, 'seller');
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
  // What it costs, worked out by the ledger, shows before placing.
  await expect(bid.locator('.bg-muted')).toBeVisible();
  await check('buy order dialog', true);
  await bid
    .getByRole('button', { name: bn.exchange.confirm.bid, exact: true })
    .click();
  await landedOn(page, /\/exchange\/orders\/[0-9a-f-]+$/);
  const trade = main.locator('a[href^="/exchange/trades/"]').first();
  await expect(trade).toBeVisible({ timeout: 30_000 });
  await trade.click();
  await landedOn(page, /\/exchange\/trades\/\d+$/);
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
  // The buyer never learns who sold to them.
  await expect(main).not.toContainText(market.sellerName);
  await check('the trade, bought', true);

  // Collect: the buyer opens the receipt the trade gave them and asks.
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

  expect(problems).toEqual([]);
});
