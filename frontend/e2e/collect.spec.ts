import {
  demoSellerStock,
  expect,
  go,
  signInAs,
  signOut,
  test,
} from './support';

/**
 * Collecting crop: a seller asks to take crop out of a fresh 200 kg receipt
 * and gets the gate code; the site's operator hands over half of it with
 * that code, which closes the collection on the spot and leaves the rest
 * on the receipt.
 */
test('a seller asks to collect; the operator hands part over with the gate code', async ({
  page,
  errors,
}) => {
  void errors;
  const receipt = await demoSellerStock(page);
  await signInAs(page, 'seller');
  await go(page, `/warehouse/receipts/${receipt}`);
  await page.getByRole('button', { name: 'Collect', exact: true }).click();
  const ask = page.getByRole('dialog');
  // Everything free is offered: the whole 200 kg.
  await expect(ask.getByLabel('Kilograms to Collect')).toHaveValue('200');
  await ask.getByRole('button', { name: 'Ask to Collect' }).click();
  await page.waitForURL(/\/warehouse\/collections\/[0-9a-f-]+$/);
  const collection = new URL(page.url()).pathname;
  const main = page.getByRole('main');
  await expect(main.getByText('Waiting at the Gate')).toBeVisible();
  const code = (await main.getByText(/^\d{6}$/).textContent())!;
  await signOut(page);

  await signInAs(page, 'warehouse');
  await go(page, collection);
  await page.getByRole('button', { name: 'Hand Over' }).click();
  const hand = page.getByRole('dialog');
  await hand.getByLabel('Kilograms Handed Over').fill('100');
  await hand.getByLabel('Gate Code').fill(code);
  await hand.getByLabel('What It Went Out On').fill(`Van ${Date.now()}`);
  await hand.getByRole('button', { name: 'Hand Over' }).click();
  await expect(
    page.getByText('100 kg handed over and collected.').first(),
  ).toBeVisible();
  await expect(main.getByText('Collected', { exact: true })).toBeVisible();
  // The rest stays on the receipt, still the seller's.
  await go(page, `/warehouse/receipts/${receipt}`);
  await expect(main).toContainText('100 kg');
});
