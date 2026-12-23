import {
  demoSellerLoanReceipt,
  demoSellerWeGroLoan,
  demoWeGroCrop,
  expect,
  go,
  RUN,
  signInAs,
  signOut,
  test,
} from './support';

/**
 * The demo seller's tonne is set aside to settle a WeGro loan. Accounts
 * settles it from the receipt: 10,000 taka owed at 30 a kg takes 400 kg,
 * and the seller's 600 kg is For Sale again. Another of their receipts goes
 * back to them, owing WeGro nothing.
 */
test('Accounts settles a seller’s WeGro loan with crop, and returns a receipt', async ({
  page,
  errors,
}) => {
  void errors;
  const settling = await demoSellerLoanReceipt(page, 'loan_settlement', 1000);
  const returning = await demoSellerLoanReceipt(page, 'loan_settlement', 200);

  // The seller sees what waits for Accounts.
  await signInAs(page, 'seller');
  await go(page, `/warehouse/receipts/${settling}`);
  await expect(
    page.getByText(
      'This crop is to settle your WeGro loan: Accounts takes what the loan needs, and the rest is For Sale again.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Settle Loan' })).toBeHidden();

  // Accounts finds it under Loans > Loan Settlements and settles it.
  await signOut(page);
  await signInAs(page, 'accounts');
  await go(page, '/loans/settlements');
  await expect(
    page.getByRole('heading', { name: 'Loan Settlements' }),
  ).toBeVisible();
  await go(page, `/warehouse/receipts/${settling}`);
  await page.getByRole('button', { name: 'Settle Loan' }).click();
  const dialog = page.getByRole('dialog');
  // A loan made outside the exchange, when the seller has some running here.
  const outside = dialog.getByRole('radio', {
    name: 'A Loan Made Outside the Exchange',
  });
  if (await outside.count()) await outside.click();
  await dialog.getByLabel('Loan Reference').fill(`WG-LN-${RUN}`);
  await dialog.getByLabel('Amount Owed').fill('10000');
  await dialog.getByLabel('Price per Kilogram').fill('30');
  await expect(
    dialog.getByText(/^WeGro takes 400 kg, worth ৳\s?12,000\.$/),
  ).toBeVisible();
  await expect(
    dialog.getByText('600 kg stays the seller’s, For Sale.'),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Settle Loan' }).click();
  await expect(page.getByText('Loan settled.')).toBeVisible();

  // Listed as settled, newest first; its page shows what WeGro took.
  await go(page, '/loans/settlements?tab=settled');
  await page.locator('article').first().getByRole('link').first().click();
  await page.waitForURL(/\/loans\/settlements\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Taken by WeGro')).toBeVisible();

  // The other receipt goes back to the seller, with the reason.
  await go(page, `/warehouse/receipts/${returning}`);
  await page.getByRole('button', { name: 'Return to Seller' }).click();
  await page
    .getByRole('dialog')
    .getByLabel('Reason')
    .fill(`No WeGro loan in this name ${RUN}`);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Return to Seller' })
    .click();
  await expect(page.getByText('Receipt returned to the seller.')).toBeVisible();

  // The seller's 600 kg is For Sale; the returned one waits for their choice.
  await signOut(page);
  await signInAs(page, 'seller');
  await go(page, `/warehouse/receipts/${settling}`);
  await expect(
    page.getByText('For Sale', { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText(/600 kg/).first()).toBeVisible();
  await go(page, `/warehouse/receipts/${returning}`);
  await expect(
    page.getByText(
      'Choose what this crop is for. Until you do, it cannot be sold or collected.',
    ),
  ).toBeVisible();
});

/**
 * The demo seller has a running WeGro loan on the exchange against 200 kg.
 * Accounts settles it with the crop of another receipt, picking that loan:
 * covered, the loan is repaid and the 200 kg is For Sale again.
 */
test('Accounts pays off a seller’s running WeGro loan with crop: the loan is repaid', async ({
  page,
  errors,
}) => {
  void errors;
  const { loanId, receipt: pledged } = await demoSellerWeGroLoan(page, '7700');
  const settling = await demoSellerLoanReceipt(page, 'loan_settlement', 1000);

  await signInAs(page, 'accounts');
  await go(page, `/warehouse/receipts/${settling}`);
  await page.getByRole('button', { name: 'Settle Loan' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Which Loan')).toBeVisible();
  await dialog
    .getByRole('radio', { name: /^Loan of ৳\s?7,700 against 200 kg/ })
    .click();
  await expect(dialog.getByLabel('Loan Reference')).toBeHidden();
  // What is owed today is filled in; the price is the market's guide.
  await expect(dialog.getByLabel('Amount Owed')).toHaveValue(/^7,?7\d\d/);
  await dialog.getByLabel('Amount Owed').fill('8000');
  await dialog.getByLabel('Price per Kilogram').fill('30');
  await expect(
    dialog.getByText('The loan is repaid, and its 200 kg is For Sale again.'),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Settle Loan' }).click();
  await expect(page.getByText('Loan settled.')).toBeVisible();

  // The receipt's card links to the loan, now repaid.
  await page.getByRole('link', { name: 'Open the Loan It Paid' }).click();
  await page.waitForURL(new RegExp(`/loans/${loanId}$`));
  await expect(page.getByText('Repaid').first()).toBeVisible();

  // The seller's pledged crop is For Sale again.
  await signOut(page);
  await signInAs(page, 'seller');
  await go(page, `/warehouse/receipts/${pledged}`);
  await expect(page.getByText('For Sale').first()).toBeVisible();
});

/**
 * WeGro took 200 kg in a settlement. An admin finds it under WeGro's
 * Receipts, sells half on the exchange from its receipt and asks for the
 * rest to be collected by someone they name.
 */
test('an admin sells and collects WeGro’s own crop from its section', async ({
  page,
  errors,
}) => {
  void errors;
  const taken = await demoWeGroCrop(page);

  await signInAs(page, 'admin');
  await go(page, '/warehouse/lender-receipts');
  await expect(
    page.getByRole('heading', { name: 'WeGro’s Receipts' }),
  ).toBeVisible();
  await go(page, `/warehouse/receipts/${taken}`);
  await expect(page.getByText('· held as a lender')).toBeVisible();

  // Sold from its receipt: the receipt is already chosen.
  await page.getByRole('button', { name: 'Place Sell Order' }).click();
  const sell = page.getByRole('dialog');
  await expect(
    sell.getByRole('combobox', { name: 'Warehouse Receipt' }),
  ).toBeHidden();
  await sell.getByLabel('Quantity (kg)').fill('100');
  await sell.getByLabel(/^Price per/).fill('33');
  await sell.getByRole('button', { name: 'Place Sell Order' }).click();
  await page.waitForURL(/\/exchange\/orders\/[0-9a-f-]{36}$/);

  // The rest is collected by someone named: the code goes to them.
  await go(page, `/warehouse/receipts/${taken}`);
  await page.getByRole('button', { name: 'Collect', exact: true }).click();
  const ask = page.getByRole('dialog');
  await expect(
    ask.getByText(
      'Name who will collect: the code goes to them by SMS, to give at the gate once they have the crop.',
    ),
  ).toBeVisible();
  await expect(ask.getByLabel('Kilograms to Collect')).toHaveValue('100');
  await ask.getByLabel('Their Name').fill(`Jamal Uddin ${RUN}`);
  await ask.getByLabel('Their Mobile Number').fill('01711000000');
  await ask.getByRole('button', { name: 'Ask to Collect' }).click();
  await page.waitForURL(/\/warehouse\/collections\/[0-9a-f-]+$/);
  await expect(
    page.getByRole('main').getByText('Waiting at the Gate'),
  ).toBeVisible();
});
