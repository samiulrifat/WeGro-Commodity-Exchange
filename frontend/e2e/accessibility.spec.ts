import { a11yOn, findings } from './checks';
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
 * Every role's every menu page and one record of each kind checked with axe
 * against WCAG 2.1 AA (names, labels, contrast, landmarks, focusable
 * controls), in English and then the sign-in page in Bengali. On the phone
 * every control is also at least 44 px each way, as fingers need, and no
 * page scrolls sideways. All of it twice: in the light theme and in the dark
 * one (the device set to dark, which the app follows), so no text or button
 * fades into a dark page.
 */

for (const scheme of ['light', 'dark'] as const) {
  test.describe(scheme, () => {
    test.use({ colorScheme: scheme });

    test(`${scheme}: sign-in and the public pages`, async ({
      page,
      errors,
    }, info) => {
      void errors;
      const problems: string[] = [];
      const phone = info.project.name === 'phone';
      const check = async (where: string) => {
        problems.push(...(await a11yOn(page, where, phone)));
      };
      for (const lang of ['en', 'bn'] as const) {
        await page.goto('/sign-in');
        if (lang === 'bn') await switchLanguage(page, 'bn');
        for (const tab of [null, 'Demo', 'ডেমো']) {
          if (tab) {
            const button = page.getByRole('tab', { name: tab });
            if (!(await button.count())) continue;
            await button.click();
          }
          problems.push(...(await findings(page)).map((f) => `${lang}: ${f}`));
        }
        // The price pages, open to anyone: the list, then the first product.
        await page.goto('/prices');
        await switchLanguage(page, lang);
        const first = page.locator('main article a[href^="/prices/"]').first();
        await first.waitFor();
        await check(`${lang} /prices`);
        await first.click();
        await page
          .locator('main figure svg, main [role="tabpanel"], main h2')
          .first()
          .waitFor();
        await page.waitForLoadState('networkidle');
        await check(`${lang} ${new URL(page.url()).pathname}`);
      }
      expect(problems).toEqual([]);
    });

    for (const role of ROLES) {
      test(`${scheme}, ${role}: every page passes axe`, async ({
        page,
        errors,
      }, info) => {
        void errors;
        test.skip(
          role === 'super_admin' && !SUPER_ADMIN.password,
          'Set E2E_SUPER_ADMIN_PASSWORD to include the super admin',
        );
        await signInAs(page, role);
        const problems: string[] = [];
        const phone = info.project.name === 'phone';
        await everyPage(page, role, async (path) => {
          problems.push(...(await a11yOn(page, path, phone)));
        });
        expect(problems).toEqual([]);
      });
    }
  });
}
