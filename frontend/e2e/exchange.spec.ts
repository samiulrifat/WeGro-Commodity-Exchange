import { demoSellerAsk, expect, go, signInAs, signOut, test } from './support';

/**
 * The exchange from a trader's seat: a seller's sell order waits on the book,
 * in their orders and on their dashboard, and they take it off again; buyers read what trading
 * costs on the Fees page.
 */
test('a seller sees their sell order and cancels it; a buyer reads the fees', async ({
  page,
  errors,
}) => {
  void errors;
  const { order, product } = await demoSellerAsk(page);
  await signInAs(page, 'seller');
  // Traders land on their own dashboard, which lists their open orders.
  await expect(page).toHaveURL(/\/dashboard$/);
  const orders = page
    .getByRole('heading', { name: 'Your Open Orders' })
    .locator('xpath=ancestor::section[1]');
  await expect(
    orders.locator(`a[href="/exchange/orders/${order}"]`),
  ).toBeVisible();
  await go(page, `/exchange/products/${product}`);
  await expect(page.getByRole('main')).toContainText('100');
  await go(page, `/exchange/orders/${order}`);
  await page.getByRole('button', { name: 'Cancel Order' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Cancel Order' })
    .click();
  await expect(page.getByText('Order cancelled').first()).toBeVisible();
  await signOut(page);

  await signInAs(page, 'buyer');
  await go(page, '/exchange/fees');
  await expect(page.getByRole('heading', { name: 'Fees' })).toBeVisible();
  await expect(page.getByText('Fee Table')).toBeVisible();
  // Only the super admin changes them.
  await expect(page.getByRole('button', { name: 'Edit Fees' })).toHaveCount(0);
});
