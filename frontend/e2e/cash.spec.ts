import {
  demoBuyerBank,
  expect,
  go,
  RUN,
  SUPER_ADMIN,
  signInAs,
  signOut,
  test,
} from './support';

/** Waits for the POST that creates a record under `path` and gives its id. */
const created = (page: import('@playwright/test').Page, path: string) =>
  page
    .waitForResponse(
      (r) =>
        new URL(r.url()).pathname === path && r.request().method() === 'POST',
    )
    .then(async (r) => ((await r.json()) as { data: { id: string } }).data.id);

/**
 * Money in and out of a trader's balance. Each step takes two different
 * Accounts people: the demo Accounts account does the first, the super admin
 * (who holds every office power) the second. A buyer pays in and sends
 * proof; it is recorded against the bank statement and approved, and shows
 * on the buyer's statement. Then the buyer takes part of it out to their
 * verified bank account; it is paid, the payout confirmed, and that shows too.
 */
test('a buyer pays in and takes money out, each step checked by two Accounts people', async ({
  page,
  errors,
}) => {
  test.skip(!SUPER_ADMIN.password, 'needs E2E_SUPER_ADMIN_PASSWORD');
  void errors;
  await demoBuyerBank(page);
  // Amounts unique to the run, so the statement shows this run's moves.
  const extra = Number.parseInt(RUN.slice(-3), 36) % 900;
  const inTaka = 2000 + extra;
  const outTaka = 1000 + extra;
  const shown = (taka: number) =>
    new RegExp(`৳.${taka.toLocaleString('en-US')}(?!\\d)`);

  // The buyer picks the account paid into, then sends proof.
  await signInAs(page, 'buyer');
  await go(page, '/money');
  await page.getByRole('button', { name: 'Pay In', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'I Paid Into This Account', exact: true })
    .first()
    .click();
  const proof = page.getByRole('dialog');
  await proof.getByRole('button', { name: 'Cash', exact: true }).click();
  await proof.getByLabel('Amount Transferred').fill(String(inTaka));
  await proof.locator('#proof-files').setInputFiles({
    name: 'slip.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(
      '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
    ),
  });
  const payIn = created(page, '/api/pay-ins');
  await proof
    .getByRole('button', { name: 'Submit for Review', exact: true })
    .click();
  const payInId = await payIn;
  await expect(proof).toBeHidden();
  await signOut(page);

  // Accounts finds it on the bank statement and records it.
  await signInAs(page, 'accounts');
  await go(page, `/cash/pay-ins/${payInId}`);
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  const record = page.getByRole('dialog');
  await record.getByLabel('Amount', { exact: true }).fill(String(inTaka));
  await record
    .getByLabel('Bank Reference', { exact: true })
    .fill(`STMT-IN-${RUN}`);
  await record.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(record).toBeHidden();
  // Not by the same person a second time.
  await expect(
    page.getByRole('button', { name: 'Approve', exact: true }),
  ).toBeHidden();
  await signOut(page);

  // A second Accounts person approves it.
  await signInAs(page, 'super_admin');
  await go(page, `/cash/pay-ins/${payInId}`);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  const approve = page.getByRole('dialog');
  await approve.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(approve).toBeHidden();
  await signOut(page);

  // The buyer sees it on their statement, then takes some out.
  await signInAs(page, 'buyer');
  await go(page, '/money');
  await expect(page.getByText(shown(inTaka)).first()).toBeVisible();
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
  const withdraw = page.getByRole('dialog');
  await withdraw.getByLabel('Amount', { exact: true }).fill(String(outTaka));
  const withdrawal = created(page, '/api/withdrawals');
  await withdraw.getByRole('button', { name: 'Withdraw', exact: true }).click();
  const withdrawalId = await withdrawal;
  await expect(withdraw).toBeHidden();
  await signOut(page);

  // Accounts pays it into the buyer's bank account and records the reference.
  await signInAs(page, 'accounts');
  await go(page, `/cash/withdrawals/${withdrawalId}`);
  await expect(page.getByText('0987654321')).toBeVisible();
  await page.getByRole('button', { name: 'Pay', exact: true }).click();
  const pay = page.getByRole('dialog');
  await pay
    .getByLabel('Bank Reference', { exact: true })
    .fill(`PAY-OUT-${RUN}`);
  await pay.getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(pay).toBeHidden();
  await signOut(page);

  // A second Accounts person confirms the money left.
  await signInAs(page, 'super_admin');
  await go(page, `/cash/withdrawals/${withdrawalId}`);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  const confirm = page.getByRole('dialog');
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(confirm).toBeHidden();
  await signOut(page);

  // The buyer sees the payout on their statement.
  await signInAs(page, 'buyer');
  await go(page, '/money');
  await expect(
    page.getByRole('link', { name: 'Paid Out to Your Bank' }).first(),
  ).toHaveAttribute('href', `/money/withdrawals/${withdrawalId}`);
});
