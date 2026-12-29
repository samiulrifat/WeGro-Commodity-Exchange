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

/**
 * The demo seller applies to WeGro for 30,000 taka; Operations records it,
 * CRM offers 25,000, the seller accepts the lower terms, and Accounts
 * disburses it with the payment's reference: the loan runs.
 */
test('a WeGro loan goes Operations, CRM, the seller, then Accounts', async ({
  page,
  errors,
}) => {
  void errors;
  const receipt = await demoSellerLoanReceipt(page);

  await signInAs(page, 'seller');
  await go(page, `/warehouse/receipts/${receipt}`);
  await page.getByRole('button', { name: 'Apply for a Loan' }).click();
  const apply = page.getByRole('dialog');
  await apply.getByRole('radio', { name: 'WeGro' }).check();
  await apply.getByLabel('Amount Asked').fill('30000');
  await apply.getByLabel('Term in Months').fill('6');
  await apply.getByRole('button', { name: 'Apply for a Loan' }).click();
  await expect(page.getByText('Application sent to the lender.')).toBeVisible();
  await page.getByRole('link', { name: 'Loan from WeGro' }).click();
  await page.waitForURL(/\/loans\/[0-9a-f-]{36}$/);
  const loan = new URL(page.url()).pathname;
  await expect(
    page.getByText('WeGro is recording your application.'),
  ).toBeVisible();

  // Operations records it, with a note for CRM.
  await signOut(page);
  await signInAs(page, 'operations');
  await go(page, loan);
  await page.getByRole('button', { name: 'Record and Send to CRM' }).click();
  const record = page.getByRole('dialog');
  await record.getByLabel('Note for CRM (Optional)').fill(`Checked ${RUN}`);
  await record.getByRole('button', { name: 'Record and Send to CRM' }).click();
  await expect(page.getByText('Recorded and sent to CRM.')).toBeVisible();
  await expect(
    page.getByText('Waiting for CRM to set the terms.'),
  ).toBeVisible();

  // CRM offers less than asked.
  await signOut(page);
  await signInAs(page, 'crm');
  await go(page, loan);
  await expect(page.getByText(`Checked ${RUN}`)).toBeVisible();
  await page.getByRole('button', { name: 'Set the Terms' }).click();
  const terms = page.getByRole('dialog');
  await terms.getByLabel('Amount Offered').fill('25000');
  await terms.getByLabel('Interest Rate (% a Year)').fill('10');
  await terms.getByLabel('Due Date').fill(bdDay(180));
  await terms.getByRole('button', { name: 'Set the Terms' }).click();
  await expect(page.getByText('Terms sent.')).toBeVisible();

  // The seller accepts the lower terms.
  await signOut(page);
  await signInAs(page, 'seller');
  await go(page, loan);
  await expect(page.getByText(/WeGro offers ৳\s?25,000 of the/)).toBeVisible();
  await page.getByRole('button', { name: 'Accept the Terms' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Accept the Terms' })
    .click();
  await expect(page.getByText('Terms accepted.')).toBeVisible();

  // Accounts pays it out and records the reference: the loan runs.
  await signOut(page);
  await signInAs(page, 'accounts');
  await go(page, loan);
  await page.getByRole('button', { name: 'Disburse Loan' }).click();
  const pay = page.getByRole('dialog');
  await pay.getByLabel('Bank Reference').fill(`E2E-WG-${RUN}`);
  await pay.getByRole('button', { name: 'Disburse Loan' }).click();
  await expect(page.getByText('Loan disbursed.')).toBeVisible();
  await expect(
    page.getByText('Running', { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText(`E2E-WG-${RUN}`)).toBeVisible();
});
