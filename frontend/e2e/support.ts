import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, type Page, test as base } from '@playwright/test';
import { AREAS, NAV } from '../src/app/navigation';
import { bn } from '../src/i18n/bn';

/** Roles with a demo account (DEMO_MODE on the backend). */
export type Role =
  | 'super_admin'
  | 'admin'
  | 'accounts'
  | 'auditor'
  | 'buyer'
  | 'seller'
  | 'warehouse'
  | 'inspector'
  | 'lender'
  | 'operations'
  | 'crm'
  | 'output';

/** How each demo account's button reads (its role, in English). */
const ROLE_NAMES: Record<Role, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  accounts: 'Accounts',
  auditor: 'Auditor',
  buyer: 'Buyer',
  seller: 'Seller',
  warehouse: 'Warehouse Operator',
  inspector: 'Quality Inspector',
  lender: 'Lender',
  operations: 'Operations',
  crm: 'CRM',
  output: 'Output',
};

/**
 * The super admin is not a demo account: their phone and password, as given
 * to `npm run data:reset`, come from the environment (never the repo).
 */
export const SUPER_ADMIN = {
  phone: process.env.E2E_SUPER_ADMIN_PHONE ?? '01711000000',
  password: process.env.E2E_SUPER_ADMIN_PASSWORD,
};

/** Sign-ins are limited to 10 a minute: at least this long between them. */
const SIGN_IN_GAP_MS = 6500;
let lastSignIn = 0;

/**
 * Signs in as a role's demo account through the sign-in page, as a person
 * would, pacing sign-ins under the limit and waiting out a refusal. Ends in
 * `lang` (English unless asked): the choice is saved to the account, so an
 * earlier run may have left it in Bengali.
 */
export async function signInAs(
  page: Page,
  role: Role,
  lang: 'en' | 'bn' = 'en',
): Promise<void> {
  const name = ROLE_NAMES[role];
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = lastSignIn + SIGN_IN_GAP_MS - Date.now();
    if (wait > 0) await page.waitForTimeout(wait);
    lastSignIn = Date.now();
    await page.goto('/sign-in');
    // The page keeps the last language used: find the buttons in English.
    await switchLanguage(page, 'en');
    if (role === 'super_admin') {
      // Not a demo account: signs in with the phone and password set at reset.
      await page.locator('#sign-in-phone').fill(SUPER_ADMIN.phone);
      await page.locator('#sign-in-password').fill(SUPER_ADMIN.password!);
      await page.locator('#sign-in-password').press('Enter');
    } else {
      await page.getByRole('tab', { name: 'Demo' }).click();
      await page
        .getByRole('button', { name: new RegExp(`^${name}\\b`) })
        .first()
        .click();
    }
    // Signed in, refused for going too fast, or no answer in time: the
    // last two wait and try again.
    const outcome = await Promise.race([
      page
        .waitForURL((u) => !u.pathname.startsWith('/sign-in'), {
          timeout: 20_000,
        })
        .then(() => 'in' as const),
      page
        .getByText(/Too many|অনেকবার/)
        .first()
        .waitFor({ timeout: 20_000 })
        .then(() => 'limited' as const),
    ]).catch(() => 'stalled' as const);
    if (outcome === 'in') {
      await expect(page.locator('main')).toBeVisible();
      await switchLanguage(page, lang);
      return;
    }
    await page.waitForTimeout(30_000);
  }
  throw new Error(`Could not sign in as ${role}`);
}

/** A file sent in a form, as Playwright takes it. */
type FormFile = { name: string; mimeType: string; buffer: Buffer };

/**
 * A demo account's calls to the API, for setting up what a story starts
 * from. JSON by default; a call with `form` sends it as multipart instead.
 */
async function apiAs(page: Page, role: Exclude<Role, 'super_admin'>) {
  const wait = lastSignIn + SIGN_IN_GAP_MS - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  lastSignIn = Date.now();
  const signedIn = await page.request.post('/api/auth/demo/login', {
    data: { role },
  });
  expect(
    signedIn.ok(),
    `${role}: ${signedIn.status()} ${await signedIn.text()}`,
  ).toBe(true);
  const token = ((await signedIn.json()) as { data: { accessToken: string } })
    .data.accessToken;
  return async <T>(
    method: string,
    path: string,
    data?: object,
    form?: Record<string, string | FormFile>,
  ) => {
    const res = await page.request.fetch(`/api${path}`, {
      method,
      headers: { authorization: `Bearer ${token}` },
      ...(form ? { multipart: form } : { data }),
    });
    expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true);
    return ((await res.json()) as { data: T }).data;
  };
}
type Api = Awaited<ReturnType<typeof apiAs>>;

const bdDay = (offset: number) =>
  new Date(Date.now() + 6 * 3_600_000 + offset * 86_400_000)
    .toISOString()
    .slice(0, 10);

type Product = {
  code: string;
  name: string;
  nameBn: string;
  qualityLimits: Array<{ measure: string }>;
};

/**
 * The demo operator's site, through the API: the demo operator is put on a
 * site if they have none, and the demo inspector on it too. Gives the
 * active products kept there and the API calls of the three.
 */
async function demoSite(page: Page) {
  const operator = await apiAs(page, 'warehouse');
  const admin = await apiAs(page, 'admin');
  let [site] = await operator<Array<{ id: string; name: string }>>(
    'GET',
    '/warehouse-sites',
  );
  if (!site) {
    [site] = await admin<Array<{ id: string; name: string }>>(
      'GET',
      '/warehouse-sites',
    );
    const { id } = await operator<{ id: string }>('GET', '/auth/me');
    await admin('PUT', `/warehouse-operators/${id}`, { siteId: site!.id });
  }
  const inspector = await apiAs(page, 'inspector');
  const { id: inspectorId } = await inspector<{ id: string }>(
    'GET',
    '/auth/me',
  );
  await admin('PUT', `/warehouse-sites/${site!.id}/inspectors/${inspectorId}`);
  const products = await operator<Product[]>(
    'GET',
    `/products?siteId=${site!.id}&status=active`,
  );
  return {
    products,
    operator,
    inspector,
    admin,
    siteId: site!.id,
    siteName: site!.name,
  };
}

/** A product's book as a story needs it. */
type Book = {
  referencePrice?: string | null;
  high?: string | null;
  bids: unknown[];
  asks: unknown[];
};

/** A product's book, with an opening price set first if it has none. */
async function bookOf(trader: Api, admin: Api, code: string): Promise<Book> {
  const book = await trader<Book>('GET', `/products/${code}/book`);
  if (book.referencePrice) return book;
  await admin('PUT', `/products/${code}/opening-price`, { price: '30' });
  return trader<Book>('GET', `/products/${code}/book`);
}

/**
 * A fresh receipt of the demo seller's, through the API: the demo inspector
 * checks `quantity` kg of their crop as a product kept at the demo
 * operator's site and issues a QC, and the operator takes it in. Gives the receipt's id, the product, and
 * the API calls of the seller and the admin for what the story sets up next.
 */
async function demoSellerReceipt(
  page: Page,
  quantity: number,
  purpose: 'for_sale' | 'new_loan' | 'loan_settlement' = 'for_sale',
) {
  const { products, operator, inspector, admin, siteId } = await demoSite(page);
  const product = products[0]!;
  const code = product.code;
  const seller = await apiAs(page, 'seller');
  const { id: sellerId } = await seller<{ id: string }>('GET', '/auth/me');
  const qc = await inspector<{ id: string }>('POST', '/quality-checks', {
    siteId,
    sellerId,
    productCode: code,
    // Nothing found: within any limit.
    readings: product.qualityLimits.map((l) => ({
      measure: l.measure,
      value: '0',
    })),
    quantity,
    // 100 kg units: the stories trade and collect whole 100 kg.
    unitKg: 100,
    // A day back: inside the ledger's clock, wherever it is.
    checkedOn: bdDay(-1),
  });
  const receipt = await operator<{ id: string }>(
    'POST',
    '/warehouse-receipts',
    {
      qualityCheckId: qc.id,
      // A day back and a year on, as the check.
      intakeDate: bdDay(-1),
      expiresOn: bdDay(365),
    },
  );
  // Put up for sale (only such crop can be sold or collected), or kept for
  // a loan.
  await seller('POST', `/warehouse-receipts/${receipt.id}/purpose`, {
    purpose,
  });
  return { receipt: receipt.id, product: code, seller, admin };
}

/**
 * Where a story trades the demo seller's crop to the demo buyer, set up
 * through the API: a product kept at the demo operator's site whose book is
 * empty, so the two orders can only meet each other; its price for the
 * day. Gives the product, its quality measures,
 * the price, both people's names (which the other must never see) and the
 * demo seller's phone, which the operator looks them up by.
 */
export async function demoMarket(page: Page) {
  const { products, admin, siteName } = await demoSite(page);
  const buyer = await apiAs(page, 'buyer');
  let found: { product: Product; book: Book } | null = null;
  for (const product of products) {
    const book = await bookOf(buyer, admin, product.code);
    if (book.bids.length === 0 && book.asks.length === 0) {
      found = { product, book };
      break;
    }
  }
  expect(
    found,
    'a product at the demo site with nothing waiting in its book',
  ).not.toBeNull();
  const { product, book } = found!;
  const price = book.referencePrice!;
  const { fullName: buyerName } = await buyer<{ fullName: string }>(
    'GET',
    '/auth/me',
  );
  const seller = await apiAs(page, 'seller');
  const me = await seller<{ id: string; phone: string; fullName: string }>(
    'GET',
    '/auth/me',
  );
  // Sellers are paid into a verified bank account: the demo seller's is
  // entered and verified once.
  const bank = await seller<{ verified: unknown; pending: unknown }>(
    'GET',
    '/me/bank-account',
  );
  if (!bank.verified) {
    if (!bank.pending) {
      await seller('PUT', '/me/bank-account', {
        holderName: me.fullName,
        accountNumber: '2001004050123',
        routingNumber: '200100405',
      });
    }
    await admin('POST', `/participants/${me.id}/bank-account/verify`);
  }
  await page.context().clearCookies();
  return {
    product: product.code,
    productName: product.name,
    productNameBn: product.nameBn,
    measures: product.qualityLimits.map((l) => l.measure),
    price,
    sellerPhone: me.phone,
    sellerName: me.fullName,
    buyerName,
    siteName,
  };
}

/**
 * A fresh sell order of the demo seller's, through the API: a fresh 100 kg
 * receipt (above), asked for at the top of today's price limit, so it waits
 * on the book rather than trading. Gives the order's id and the product.
 */
export async function demoSellerAsk(
  page: Page,
): Promise<{ order: string; product: string }> {
  const {
    receipt,
    product: code,
    seller,
    admin,
  } = await demoSellerReceipt(page, 100);
  const book = await bookOf(seller, admin, code);
  const ask = await seller<{ id: string }>('POST', '/orders/asks', {
    receiptId: receipt,
    quantity: 100,
    minQuantity: 100,
    price: book.high ?? book.referencePrice,
    endsOn: bdDay(7),
  });
  // The API sign-ins left their session cookie: the story signs in afresh.
  await page.context().clearCookies();
  return { order: ask.id, product: code };
}

/**
 * A fresh 200 kg receipt of the demo seller's (above), for a story that
 * collects from it. Gives the receipt's id.
 */
export async function demoSellerStock(page: Page): Promise<string> {
  const { receipt } = await demoSellerReceipt(page, 200);
  await page.context().clearCookies();
  return receipt;
}

/**
 * A fresh receipt of the demo seller's (200 kg unless said), kept for a New
 * Loan or to settle a WeGro loan with, for a story about loans. Gives the
 * receipt's id.
 */
export async function demoSellerLoanReceipt(
  page: Page,
  purpose: 'new_loan' | 'loan_settlement' = 'new_loan',
  quantity = 200,
): Promise<string> {
  const { receipt } = await demoSellerReceipt(page, quantity, purpose);
  await page.context().clearCookies();
  return receipt;
}

/**
 * A running WeGro loan of the demo seller's, through the API: `amount` taka
 * against a fresh New Loan receipt of `quantity` kg, applied for by the
 * seller, recorded by Operations, its terms set by CRM (all that was asked)
 * and disbursed by Accounts. Gives the loan's and the receipt's ids.
 */
export async function demoSellerWeGroLoan(
  page: Page,
  amount: string,
  quantity = 200,
): Promise<{ loanId: string; receipt: string }> {
  const { receipt, seller } = await demoSellerReceipt(
    page,
    quantity,
    'new_loan',
  );
  const loan = await seller<{ id: string }>('POST', '/loans', {
    receiptId: receipt,
    lenderId: '00000000-0000-4000-8000-000000000001',
    amount,
    termMonths: 6,
    note: 'For the next planting',
  });
  const operations = await apiAs(page, 'operations');
  await operations('POST', `/loans/${loan.id}/record`, {});
  const crm = await apiAs(page, 'crm');
  await crm('POST', `/loans/${loan.id}/recommend`, {
    amount,
    ratePercent: '12',
    dueDate: bdDay(180),
  });
  const accounts = await apiAs(page, 'accounts');
  await accounts('POST', `/loans/${loan.id}/disburse`, {
    paymentReference: `WG-PAY-${RUN}-${receipt.slice(2, 8)}`,
  });
  await page.context().clearCookies();
  return { loanId: loan.id, receipt };
}

/** A Bangladesh calendar day, `offset` days from today, as YYYY-MM-DD. */
/**
 * WeGro's own crop, through the API: Output offers terms for an outside
 * WeGro loan of the demo seller's with `owed` taka of a fresh tonne at ৳30
 * a kg, the seller accepts and Output confirms: 5,900 taka with the 1%
 * commission takes 200 kg. Gives the receipt WeGro took.
 */
export async function demoWeGroCrop(
  page: Page,
  owed = '5900',
): Promise<string> {
  const { receipt } = await demoSellerReceipt(page, 1000, 'loan_settlement');
  const output = await apiAs(page, 'output');
  const offered = await output<{ id: string }>(
    'POST',
    '/loan-settlements/offer',
    {
      receiptId: receipt,
      loanReference: `WG-LN-${RUN}-${receipt.slice(2, 8)}`,
      amountOwed: owed,
      pricePerKg: '30',
    },
  );
  const seller = await apiAs(page, 'seller');
  await seller('POST', `/loan-settlements/${offered.id}/accept`);
  const settled = await output<{ takenReceiptId: string }>(
    'POST',
    `/loan-settlements/${offered.id}/confirm`,
  );
  await page.context().clearCookies();
  return settled.takenReceiptId;
}

export { bdDay };

/** Signs out through the account menu, as a person would, in either language. */
export async function signOut(page: Page) {
  // The menu's button: other buttons may name an account (a bank's, to copy).
  await page
    .getByRole('button', { name: new RegExp(`^(Account|${bn.shell.account})`) })
    .and(page.locator('[aria-haspopup="menu"]'))
    .click();
  await page
    .getByRole('menuitem', {
      name: new RegExp(`^(Sign Out|${bn.shell.signOut})$`),
    })
    .click();
  await page.waitForURL((u) => u.pathname.startsWith('/sign-in'));
}

/** A short tag that keeps each run's records apart in the shared data. */
export const RUN = Date.now().toString(36).toUpperCase();

/**
 * Puts the app in `lang` with the switch in the top bar. The pressed button
 * follows the account at once, while the page changes once the words load:
 * so press it only if it is not pressed, then wait for the page.
 */
export async function switchLanguage(page: Page, lang: 'en' | 'bn') {
  const button = page
    .getByRole('button', { name: lang === 'bn' ? /^বাংলা$/ : /^EN\b/ })
    .first();
  if ((await button.getAttribute('aria-pressed')) !== 'true')
    await button.click();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
}

/** Navigates inside the app without reloading (the session lives in memory). */
export async function go(page: Page, path: string) {
  await page.evaluate((to) => {
    history.pushState({}, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await page.waitForLoadState('networkidle');
}

/** Every page in a role's menu: each section's pages, or the section itself. */
export function pagesOf(role: Role): string[] {
  return NAV[role].flatMap((item) =>
    item.pages ? item.pages.map((p) => p.to) : [AREAS[item.area].to],
  );
}

/** Every role, for sweeps that read the whole app as each one. */
export const ROLES: Role[] = Object.keys(ROLE_NAMES) as Role[];

/**
 * Opens every page in a role's menu, then one record of each kind linked
 * from them (a project, a deal, a receipt…), calling `visit` on each once
 * it has settled.
 */
export async function everyPage(
  page: Page,
  role: Role,
  visit: (path: string) => Promise<void>,
) {
  const menu = pagesOf(role);
  const seen = new Set<string>();
  const queue = [...menu];
  for (let i = 0; i < queue.length; i++) {
    const path = queue[i]!;
    await go(page, path);
    if (i < menu.length) {
      const links = await page
        .locator('main a[href^="/"]')
        .evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
      for (const href of links) {
        const kind = href
          .split('?')[0]!
          .replace(/\/(0x)?[0-9a-f-]{8,}|\/\d+(?=\/|$)/gi, '/:id');
        if (kind.includes(':id') && !seen.has(kind)) {
          seen.add(kind);
          queue.push(href);
        }
      }
    }
    // Let lists and charts settle.
    await page.waitForTimeout(400);
    await visit(path);
  }
}

/**
 * A test that fails on any error the page logs or throws, except failed
 * network requests the app already handles (a 401 before a session renews).
 */
/**
 * E2E_COVERAGE=1: each test's browser coverage of the app's own files, for
 * scripts/coverage-report.mjs to merge with the unit tests'.
 */
const coverageDir = 'coverage/e2e-raw';
export const test = base.extend<{ errors: string[]; coverage: void }>({
  coverage: [
    async ({ page, browserName }, use, info) => {
      const on = !!process.env.E2E_COVERAGE && browserName === 'chromium';
      if (on) await page.coverage.startJSCoverage({ resetOnNavigation: false });
      await use();
      if (!on) return;
      const entries = (await page.coverage.stopJSCoverage()).filter((e) =>
        /\/src\//.test(new URL(e.url).pathname),
      );
      mkdirSync(coverageDir, { recursive: true });
      writeFileSync(
        `${coverageDir}/${info.testId}-${info.repeatEachIndex}.json`,
        JSON.stringify(entries),
      );
    },
    { auto: true },
  ],
  errors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (
        m.type() === 'error' &&
        !/Failed to load resource|401|429/.test(m.text())
      )
        errors.push(m.text());
    });
    await use(errors);
    expect(errors, 'errors in the browser console').toEqual([]);
  },
});

export { expect };
