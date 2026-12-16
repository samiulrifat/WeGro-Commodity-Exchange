import { expect, go, RUN, signInAs, signOut, test } from './support';

/**
 * The super admin finds the partner bank under People > Lenders and
 * registers a staff member there; the bank's demo staff member sees their
 * bank, with its staff, on My Bank.
 */
test('the super admin registers a lender’s staff member at a partner bank', async ({
  page,
  errors,
}) => {
  void errors;
  const tag = RUN.replace(/\d/g, (d) => 'ABCDEFGHIJ'[Number(d)]!);
  const name = `Shirin Akter ${tag[0]}${tag.slice(1).toLowerCase()}`;
  const digits = (n: number) =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');

  await signInAs(page, 'super_admin');
  await go(page, '/people/lenders');
  await page.getByRole('searchbox').fill('krishi');
  await page.getByRole('button', { name: 'Find' }).click();
  const bank = page.getByRole('article').filter({
    hasText: 'BANGLADESH KRISHI BANK',
  });
  await expect(bank.getByText('Taking New Loans')).toBeVisible();
  await expect(page.getByText('WeGro', { exact: true })).toBeHidden();

  await go(page, '/people/new');
  await page.getByRole('button', { name: 'Lender', exact: true }).click();
  await page.locator('#staff-bank').click();
  await page.getByRole('option', { name: 'BANGLADESH KRISHI BANK' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel('Full Name').fill(name);
  await page.getByLabel('Mobile Number').fill(`0196${digits(7)}`);
  await page
    .getByLabel('NID Number')
    .fill(`${2 + Math.floor(Math.random() * 7)}${digits(9)}`);
  await page.getByLabel('Date of Birth').fill('1987-07-07');
  await page.locator('#register-district').click();
  await page.getByRole('option', { name: 'Dhaka', exact: true }).click();
  await page.getByLabel('Address').fill('Motijheel, Dhaka');
  await page.getByRole('button', { name: 'Check Details' }).click();
  await expect(
    page.getByText(/Ready to Register|Can Be Registered with Warnings/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Register Lender' }).click();
  await expect(
    page.getByText(`${name} is registered as Lender.`),
  ).toBeVisible();
  await page.getByRole('link', { name: 'View Profile' }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  const works = page.locator('#main').getByText('BANGLADESH KRISHI BANK');
  await expect(works).toBeVisible();

  // The demo lender works there too, and sees the newcomer among its staff.
  await signOut(page);
  await signInAs(page, 'lender');
  await expect(page.getByText('You work at')).toBeVisible();
  await page.getByRole('link', { name: 'Open My Bank' }).click();
  await page.waitForURL(/\/bank$/);
  await expect(page.getByText(name)).toBeVisible();
});
