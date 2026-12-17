import { englishOn } from './checks';
import {
  everyPage,
  expect,
  go,
  type Role,
  ROLES,
  signInAs,
  SUPER_ADMIN,
  switchLanguage,
  test,
} from './support';

/**
 * Every role's every menu page in Bengali (item 24): no English sentence
 * and no string from the English dictionary may show, and nothing may
 * scroll sideways. People's and projects' own names are theirs and stay.
 */

for (const role of ROLES) {
  test(`${role}: every page reads in Bengali`, async ({ page, errors }) => {
    void errors;
    test.skip(
      role === 'super_admin' && !SUPER_ADMIN.password,
      'Set E2E_SUPER_ADMIN_PASSWORD to include the super admin',
    );
    await signInAs(page, role, 'bn');
    const problems: string[] = [];
    await everyPage(page, role, async (path) => {
      problems.push(...(await englishOn(page, path)));
    });
    expect(problems).toEqual([]);
  });
}

/**
 * Records the menu sweep does not reach, because their lists open on
 * another tab: a paid trade (with its payout), a running and a closed loan,
 * a settled and a returned loan settlement, a used QC. Each list's first
 * record is read in Bengali like the menu pages. Demo accounts are made
 * after the sample data, so on fresh data some lists are empty until other
 * stories fill them: an empty list is noted and passed over.
 */
const RECORD_LISTS: Partial<Record<Role, string[]>> = {
  accounts: [
    '/exchange/trades?tab=paid',
    '/exchange/trades?tab=expired',
    '/loans?tab=active',
    '/loans/settlements?tab=settled',
    '/loans/settlements?tab=returned',
  ],
  seller: ['/exchange/trades?tab=paid', '/loans?tab=closed'],
  lender: ['/loans?tab=closed'],
  inspector: ['/warehouse/quality-checks?tab=used'],
};
const RECORD = /\/(0x)?[0-9a-f-]{8,}$|\/\d+$/i;

for (const [role, lists] of Object.entries(RECORD_LISTS) as Array<
  [Role, string[]]
>) {
  test(`${role}: records on other tabs read in Bengali`, async ({
    page,
    errors,
  }) => {
    void errors;
    await signInAs(page, role, 'bn');
    const problems: string[] = [];
    let read = 0;
    for (const list of lists) {
      await go(page, list);
      // The list's first record, given a few seconds to load.
      let record: string | undefined;
      for (let tries = 0; tries < 10 && !record; tries++) {
        await page.waitForTimeout(500);
        const hrefs = await page
          .locator('main a[href^="/"]')
          .evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
        record = hrefs.find((h) => RECORD.test(h.split('?')[0]!));
      }
      if (!record) {
        test.info().annotations.push({ type: 'empty list', description: list });
        continue;
      }
      await go(page, record);
      await page.waitForTimeout(400);
      problems.push(...(await englishOn(page, record)));
      read++;
    }
    test.skip(read === 0, `no records yet on ${lists.join(', ')}`);
    expect(problems).toEqual([]);
  });
}

test('the public price pages read in Bengali', async ({ page, errors }) => {
  void errors;
  await page.goto('/prices');
  await switchLanguage(page, 'bn');
  const first = page.locator('main article a[href^="/prices/"]').first();
  await first.waitFor();
  const problems = await englishOn(page, '/prices');
  await first.click();
  await page.locator('main h2').first().waitFor();
  await page.waitForLoadState('networkidle');
  problems.push(...(await englishOn(page, new URL(page.url()).pathname)));
  expect(problems).toEqual([]);
});
