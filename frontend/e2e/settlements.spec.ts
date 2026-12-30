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
 * The demo seller's tonne is set aside to settle a WeGro loan. Output
 * offers 30 a kg for 10,000 taka owed; the seller asks 32, which Output
 * accepts and confirms: WeGro takes 400 kg worth 12,800, its 1% commission
 * is 128, and the 2,672 over is for Accounts to pay, in Settlement Payouts.
 * The seller's 600 kg is For Sale again. Another of their receipts goes back
 * to them, owing WeGro nothing.
 */
test('Output and the seller agree a price, Output settles the loan with crop, and a receipt goes back', async ({
  page,
  errors,
}) => {
  void errors;
  const settling = await demoSellerLoanReceipt(page, 'loan_settlement', 1000);
  const returning = await demoSellerLoanReceipt(page, 'loan_settlement', 200);

  // The seller sees what waits for Output.
  await signInAs(page, 'seller');
  await go(page, `/warehouse/receipts/${settling}`);
  await expect(
    page.getByText(
      'This crop is to settle your WeGro loan: Output will offer a price for it.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Offer Terms' })).toBeHidden();

  // Output finds it under Loans > Loan Settlements and offers terms.
  await signOut(page);
  await signInAs(page, 'output');
  await go(page, '/loans/settlements');
  await expect(
    page.getByRole('heading', { name: 'Loan Settlements' }),
  ).toBeVisible();
  await go(page, `/warehouse/receipts/${settling}`);
  await page.getByRole('button', { name: 'Offer Terms' }).click();
  let dialog = page.getByRole('dialog');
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
    dialog.getByText(/^WeGro’s commission of 1\.00%: ৳\s?120\.$/),
  ).toBeVisible();
  await expect(
    dialog.getByText('600 kg stays the seller’s, For Sale.'),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Send to the Seller' }).click();
  await expect(page.getByText('Terms sent to the seller.')).toBeVisible();

  // The seller asks more.
  await signOut(page);
  await signInAs(page, 'seller');
  await go(page, `/warehouse/receipts/${settling}`);
  await expect(page.getByText(/^WeGro offers these terms\./)).toBeVisible();
  await page.getByRole('button', { name: 'Ask a Higher Price' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Price You Ask a Kilogram').fill('32');
  await dialog.getByRole('button', { name: 'Ask a Higher Price' }).click();
  await expect(page.getByText('Your price was sent to WeGro.')).toBeVisible();

  // Output accepts the seller's price and confirms.
  await signOut(page);
  await signInAs(page, 'output');
  await go(page, '/loans/settlements?tab=open');
  await go(page, `/warehouse/receipts/${settling}`);
  await expect(page.getByText(/^The seller asked ৳\s?32 a kg$/)).toBeVisible();
  await page.getByRole('button', { name: 'Accept Their Price' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Accept Their Price' })
    .click();
  await expect(page.getByText('Agreed.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm Settlement' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirm Settlement' })
    .click();
  await expect(page.getByText('Loan settled.')).toBeVisible();

  // Its page shows what WeGro took, and what is over for Accounts to pay.
  await page.getByRole('link', { name: /^WeGro takes 400 kg/ }).click();
  await page.waitForURL(/\/loans\/settlements\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Taken by WeGro')).toBeVisible();
  await expect(
    page.getByText(/^Over for the seller: ৳\s?2,672, for Accounts to pay\.$/),
  ).toBeVisible();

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

  // Accounts pays what is over from Settlement Payouts, apart from trades'.
  await signOut(page);
  await signInAs(page, 'accounts');
  await go(page, '/payments/settlement-payouts');
  await expect(
    page.getByRole('heading', { name: 'Settlement Payouts' }),
  ).toBeVisible();
  await expect(page.locator('article').first()).toBeVisible();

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
 * Output offers terms for it with the crop of another receipt, picking that
 * loan; the seller accepts and Output confirms: covered, the loan is repaid
 * and the 200 kg is For Sale again.
 */
test('Output pays off a seller’s running WeGro loan with crop: the loan is repaid', async ({
  page,
  errors,
}) => {
  void errors;
  const { loanId, receipt: pledged } = await demoSellerWeGroLoan(page, '7700');
  const settling = await demoSellerLoanReceipt(page, 'loan_settlement', 1000);

  await signInAs(page, 'output');
  await go(page, `/warehouse/receipts/${settling}`);
  await page.getByRole('button', { name: 'Offer Terms' }).click();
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
  await dialog.getByRole('button', { name: 'Send to the Seller' }).click();
  await expect(page.getByText('Terms sent to the seller.')).toBeVisible();

  // The seller accepts.
  await signOut(page);
  await signInAs(page, 'seller');
  await go(page, `/warehouse/receipts/${settling}`);
  await page.getByRole('button', { name: 'Accept Terms' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Accept Terms' })
    .click();
  await expect(page.getByText('Agreed.', { exact: true })).toBeVisible();

  // Output confirms; the receipt's card links to the loan, now repaid.
  await signOut(page);
  await signInAs(page, 'output');
  await go(page, `/warehouse/receipts/${settling}`);
  await page.getByRole('button', { name: 'Confirm Settlement' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirm Settlement' })
    .click();
  await expect(page.getByText('Loan settled.')).toBeVisible();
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
