import {
  bdDay,
  demoSellerLoanReceipt,
  expect,
  go,
  RUN,
  signInAs,
  signOut,
  test,
} from './support';

/**
 * The demo seller applies for a loan against a fresh New Loan receipt to the
 * partner bank; the bank's demo staff member sees the applicant's details,
 * approves it with a payment reference, and later marks it repaid, when the
 * crop is For Sale again.
 */
test('a seller borrows against a receipt from a partner bank, and repays', async ({
  page,
  errors,
}) => {
  void errors;
  const receipt = await demoSellerLoanReceipt(page);

  // The seller applies from the receipt: the lender, the amount, the term.
  await signInAs(page, 'seller');
  await go(page, `/warehouse/receipts/${receipt}`);
  await expect(
    page.getByText(
      'This crop is for a New Loan: apply to WeGro or a partner bank.',
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Apply for a Loan' }).click();
  const apply = page.getByRole('dialog');
  await apply.getByRole('radio', { name: 'BANGLADESH KRISHI BANK' }).check();
  await apply.getByLabel('Amount Asked').fill('20000');
  await apply.getByLabel('Term in Months').fill('6');
  await apply.getByLabel('Note').fill(`Seed money ${RUN}`);
  await apply.getByRole('button', { name: 'Apply for a Loan' }).click();
  await expect(page.getByText('Application sent to the lender.')).toBeVisible();
  await expect(
    page.getByText('This receipt is held for a loan.'),
  ).toBeVisible();
  await page
    .getByRole('link', { name: 'Loan from BANGLADESH KRISHI BANK' })
    .click();
  await page.waitForURL(/\/loans\/[0-9a-f-]{36}$/);
  const loan = new URL(page.url()).pathname;
  await expect(page.getByText(`Seed money ${RUN}`)).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Withdraw Application' }),
  ).toBeVisible();

  // The bank's staff member approves it, recording what was paid out.
  await signOut(page);
  await signInAs(page, 'lender');
  await go(page, loan);
  await expect(page.getByText('Borrower', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Approve Loan' }).click();
  const approve = page.getByRole('dialog');
  await expect(approve.getByLabel('Amount Lent')).toHaveValue('20000');
  await approve.getByLabel('Interest Rate (% a Year)').fill('12');
  await approve.getByLabel('Due Date').fill(bdDay(180));
  await approve.getByLabel('Payment Reference').fill(`E2E-LOAN-${RUN}`);
  await approve.getByRole('button', { name: 'Approve Loan' }).click();
  await expect(page.getByText('Loan approved.')).toBeVisible();
  await expect(page.getByText('Interest to the Due Date')).toBeVisible();

  // Repaid outside the exchange: the bank marks it so.
  await page.getByRole('button', { name: 'Mark Repaid' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Mark Repaid' })
    .click();
  await expect(page.getByText('Loan marked repaid.')).toBeVisible();

  // The seller sees it repaid, and the crop For Sale again.
  await signOut(page);
  await signInAs(page, 'seller');
  await go(page, loan);
  await expect(page.getByText('Repaid', { exact: true })).toBeVisible();
  await go(page, `/warehouse/receipts/${receipt}`);
  await expect(
    page.getByText('For Sale', { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText('This receipt is held for a loan.')).toBeHidden();
});
