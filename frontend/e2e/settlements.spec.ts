import {
  demoSellerLoanReceipt,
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
