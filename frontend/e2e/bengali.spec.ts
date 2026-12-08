import { englishOn } from './checks';
import {
  everyPage,
  expect,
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
