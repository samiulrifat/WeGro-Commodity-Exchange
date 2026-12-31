# Frontend

The WeGro web app: every role's screens, in English and Bengali, on desktops and phones, installable and usable offline for field work. React 19 and TypeScript on Vite, Tailwind CSS with shadcn/ui (Base UI), TanStack Router, Redux Toolkit with RTK Query, i18next. It talks only to the backend's REST API (`/api`); the backend does everything with the ledger.

How it was built, item by item, is in [TODO.md](../TODO.md).

## Running it

Requires Node.js 22 or newer and the backend running with its local chain (see the [root README](../README.md) and [../backend/README.md](../backend/README.md)).

```bash
npm install
npm run dev        # http://localhost:5173
```

The dev server passes `/api` to the backend at `http://localhost:3000`. To point elsewhere, copy `.env.example` to `.env.local` and change `BACKEND_URL` (development) or `VITE_API_ORIGIN` (a build served apart from the API). Nothing in these files is secret: every `VITE_` value ends up in the browser.

Signing in: with `DEMO_MODE=true` in `backend/.env`, the sign-in page has a **Demo** tab with one ready-made account per role and no password. The sample people loaded by `npm run data:reset … --seed` sign in with the one-time passwords in `backend/sample-credentials-<time>.csv`. The super admin signs in with the phone and password given to the reset.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Development server with instant reload (no offline worker) |
| `npm run build` | Type-check, then build into `dist/` |
| `npm run preview` | Serve the build on http://localhost:4173, same `/api` proxy, offline worker included |
| `npm run typecheck` | TypeScript only (the app, the e2e tests and the configs) |
| `npm run lint` | oxlint with type information |
| `npm run format` / `format:check` | Prettier (same settings as the backend) |
| `npm test` | Unit and page tests (Vitest) |
| `npm run e2e` | End-to-end tests in a real browser against the running dev stack (see [Tests](#tests)) |
| `npm run e2e:speed` | Builds the app, serves it on :4173 and times every role's pages |
| `npm run test:all:cov` | Unit and end-to-end tests with coverage, merged (see [Coverage](#coverage)) |
| `npm run api:generate` / `api:check` | Regenerate the API client and code lists from the running backend / fail if they are out of date |
| `npm run i18n:review` | Rewrite `docs/translations-review.csv`, every string in both languages, for a native speaker |

Before a commit: `npm run typecheck && npm run lint && npm run format:check && npm test`.

## Layout

```
src/
  main.tsx      start-up: session and first page fetched at once, then the app
  app/          router, navigation map (who sees what), shell, session, start-up, offline
  routes/       one file per page; routeTree.gen.ts is generated from them (never edit)
  features/     one folder per business area: pages, components, hooks
  api/          base API and fetch (http.ts), errors, files; generated/ is generated (never edit)
  store/        Redux store; session and language slices and their listeners
  components/   shadcn/ui primitives (ui/) and shared pieces
  i18n/         en.ts, bn.ts, formatting of values inside sentences
  lib/          formats (taka, dates, digits), money in poisha, search params
  test/         page-test helpers (store, memory router, fake server)
e2e/            Playwright tests
docs/           Bengali glossary and the translation review sheet
```

Business areas in `src/features/`: account, people, sign-up, bank-details, catalog, products, warehouse, exchange, prices, buyer-payments, seller-payouts, payment-accounts, lenders, loans, surveillance, dashboard, notifications, audit, system. The payment parts money screens share (WeGro's accounts to pay into, the proof dialog, a proof file link) are in `src/components/payments`.

## Roles and pages

[src/app/navigation.ts](src/app/navigation.ts) is the one map of who sees what: each of the 12 roles' menu in order (the first entry is where the role lands), and each section's pages. The same map guards every page, and the backend checks every request again.

- A route names its area and, inside a section, its page: `staticData: { area: 'payments', page: '/payments/seller-payouts' }`. A role without them sees "not available for your role", and the page's data is never requested.
- A record page below a list (`/exchange/orders/:orderId`) needs only the section. `mayOpen(user, path)` answers the same question for links, so a link appears only where the reader may follow it.
- Desktop: a sidebar where a section with several pages opens as a dropdown. Phone: a top bar, a bottom bar (four places and More) and the section's pages as tabs under the title.
- The super admin has every office power (admin, Accounts, auditor) but does not act as people outside the office; `actsAs(role, 'accounts')` is how code asks.

Adding a page: a file under `src/routes/_app/…` with its `staticData`, the page component in its feature folder, an entry in `navigation.ts` if it belongs in a menu, its words in `en.ts` and `bn.ts`, and a page test. The router regenerates `routeTree.gen.ts` on `npm run dev` or `build`.

Warehouse pages: the receipts list with its queues as tabs (Waiting for Your Choice, Re-Checks to Confirm, Expiring Soon), My Receipts for holders, Quality Checks (New Quality Check, with the crop's Kg per Unit and the units it needs against the units free, and Withdraw for inspectors; My Quality Checks for sellers), Take In Crop for operators (the seller found by phone, then their open QC), the Lot Register (each lot's ten units and whose crop each holds) for operators, inspectors and the office, and the sites. A holder's receipt has a What Is This Crop For? card (For Sale, New Loan, Loan Settlement), shows its QC and, For Sale, its Expected Payable. It also has a Collect card for For Sale crop (whole units of the receipt of what is not held for sell orders or a trade, by themselves or someone they name). Collections (My Collections for traders) lists them with tabs by status: the holder sees the gate code and can send a new one, take the request back or dispute; the site's operator hands over with the collector's code (less than asked is allowed) or disputes; an admin settles a dispute; auditors read them.

Exchange pages, for traders and the office: Markets (every product traded, its last price and best bid and ask; where buyers and sellers land), each product's order book with the buy and sell forms (the sell form lists only For Sale crop; an admin sets an opening price until the product first trades), and Orders and Trades (My Orders and My Trades for traders, who only ever see the exchange on the other side; the office sees both sides). A trade waiting for payment shows its deadline; the buyer pays from it (I Paid Into This Account opens the proof form), and the seller and the office see its payout once paid.

Public price pages, open without signing in (a link on the sign-in page leads there): Crop Prices (`/prices`), every product's last price, its change from the previous close, the best bid and ask and what traded today, searched by name or code; and each product's page (`/prices/:code`) with today's figures, the price history and the top five prices on each side of its book, never who. Both refresh every 30 seconds. The price history (`src/features/prices`) is a card with buttons for 1 month, 3 months, 1 year and all: the daily closing price as a line over the kilograms traded as bars; hovering or tapping a day shows its open, high, low, close and kilograms, and Show Figures lists every day. The same card is on the signed-in order book page, and the Markets cards show the day's change and trading too.

Surveillance pages, for auditors and the super admin: Alerts (`/surveillance`), with Open, Closed and All tabs and a tab for each rule, found by product, trade number or person; each alert says why it was raised in one sentence from its figures, names the accounts, lists the trades that set it off and is closed in a dialog with an outcome and a note. Rules (`/surveillance/rules`), each rule switched on or off with its thresholds, and every change with who made it; admins edit it and see only this page, auditors read it.

Dashboards: everyone lands on their own at `/dashboard`. The office's (super admin, admins, Accounts, auditors, Operations, CRM, Output) leads with the queues their role acts on, then all-time figures and 12-month trends. A buyer's or seller's shows their open orders, latest trades and receipts held (those ending first), with their trades to pay, receipts waiting for their choice, QCs to bring in, collections waiting at the gate, receipts whose term ends soon and loans to repay. An operator's or inspector's shows what waits at their sites (QCs to take in, collections to hand over, re-checks due, re-checks for the inspector) and how full each site is. A lender's shows their bank's applications waiting. Both are built from the office dashboard's parts.

Payment pages, for Accounts, the super admin and auditors (Payments): Buyer Payments (Under Review, Accepted, Rejected, Refund Due, Refunded; accept with the statement reference, reject with a reason, record a refund), Seller Payouts (To Pay, Paid; Other Costs, Pay Seller, and the commission rate, which only the super admin changes), Settlement Payouts (To Pay, Paid: what a loan settlement leaves over for the seller, kept apart from trades' payouts, with the same Other Costs and Pay Seller) and Payment Accounts (WeGro's accounts buyers pay into, and its own).

Loan pages: Loans (Waiting, Running, Closed) for the office, a partner bank's staff (their bank's), Operations and CRM (WeGro's) and sellers (My Loans). Each loan's page has its actions: withdraw, approve, decline, mark repaid, claim on default; for WeGro's, step by step: Record and Send to CRM (Operations, an optional note), Set the Terms or Decline (CRM), Accept the Terms (the seller, when less than asked), Disburse Loan or Send Back to CRM (Accounts). A WeGro loan's page says whose step it waits for and shows WeGro's Steps so far and the Terms Offered. A New Loan receipt has a Loan card to apply from. Loan Settlements, under Loans for the office and Output (To Offer, Being Agreed, Settled, Returned): a Loan Settlement receipt has a Loan Settlement card. Output offers terms there (Offer Terms: the seller's running WeGro loan with what is owed today filled in, or an outside loan's reference; the amount owed; a price per kg from the market's guide), with a preview of what WeGro takes, its commission, what is over for the seller and whether the loan is repaid; or returns the receipt to its seller. The seller then accepts the terms, asks a higher price or turns them down; Output accepts their price or offers new terms, and confirms what both agreed. The card and the settlement's page show the offers and answers so far, and what is over and whether Accounts has paid it. After a settlement the card stays on the receipt, For Sale again, to show what was done. People > Lenders, for the office, lists WeGro and the partner banks (Add Bank, Change Bengali Name, Stop New Loans); a bank's staff have My Bank. A lender's own crop has its own section: Warehouse > WeGro's Receipts for admins, the super admin and auditors, and Bank's Crop > Our Bank's Receipts (with My Collections) for a bank's staff. Its receipt shows the lender as holder, with a Sell on the Exchange card (the sell form with the receipt already chosen) and a Collect card that always names who collects. A bank's page has its Bank Account card, where its payouts go.

Every list has a search box with a Find button ([search-box.tsx](src/components/search-box.tsx)), with filters and pages kept in the address; people are found by any whole word of their name, a mobile number or an NID.

## Talking to the backend

Every backend route has a generated, typed RTK Query hook:

```ts
import { useOrdersListQuery } from '@/api/generated/orders';

const { data } = useOrdersListQuery({ page: 1, status: 'open', side: 'bid' });
data?.data; // OrderDto[]
data?.meta; // { page, limit, total, totalPages }
```

- Responses are exactly what the backend sends: `{ data }`, or `{ data, meta }` for pages. After changing the backend's API, run `npm run api:generate` with the backend running; `api:check` fails while `src/api/generated/` is out of date.
- [src/api/http.ts](src/api/http.ts) sends every request with the access token (kept in memory only). On a 401 it renews the session once through the httpOnly refresh cookie, shared by every request that failed together, and repeats the request. Only a 401 from the renewal ends the session: too many requests, a server error or no connection keep it.
- [src/api/errors.ts](src/api/errors.ts): `toApiError(error)` gives one shape for any failure (kind, messages, the server's `code`, `details`, `requestId`); show it with `errorText()` or `ErrorState`.
- [src/api/files.ts](src/api/files.ts): the bank list upload, and `useApiFile(path)` for QR codes.
- Pages that change without the reader acting (the dashboard, notifications, audit and system pages) fetch afresh when opened.

## Language

English by default; the `EN | বাংলা` switch changes the whole app at once. The choice is remembered on the device and, once signed in, saved to the account, where notifications and SMS use it too.

Light or dark: the sun and moon switch beside `EN | বাংলা` (`components/theme-switch.tsx`, `lib/theme.ts`). Until it is used the app follows the device's own setting; the pick is kept on that device only (`wegro.theme`), and a small script in `index.html` sets it before the first paint, so a dark page never flashes white. The dark colours are the `.dark` block in `src/index.css`: WeGro's greens, leaf and amber brightened for a deep green-black page, every text pair WCAG AA or better. Solid fills that carry text use their `*-foreground` colour, never a fixed white, so a pill or button keeps its text readable in both themes. Printing is always light.

- Words live in [src/i18n/en.ts](src/i18n/en.ts) and [bn.ts](src/i18n/bn.ts). English is the source of every key: the type check fails if Bengali misses one, and a test checks both fill in the same values. Bengali is downloaded only when chosen.
- Every error code, input rule and notification kind from the backend must be worded: `npm run api:generate` writes the backend's lists to `src/api/generated/codes.ts`, and the type check fails until both languages have them.
- English labels (menus, titles, buttons, tabs, headings, fields, statuses) are in Title Case with formal wording; sentences are in sentence case.
- Values are formatted, never pasted: `{{n, number}}`, `{{amount, taka}}`, `{{at, date}}`, `{{at, datetime}}`, `{{role, role}}`. Any bare number filled into a sentence is shown in Bengali digits for Bengali readers; a `{{unit}}` is shown with the catalog's Bengali symbol (কেজি).
- Formats ([src/lib/format.ts](src/lib/format.ts), or `useFormat()`): taka as `৳ 1,234,567.50` with international grouping, exact for any amount (never through a float); dates in Bangladesh time (`১৭ অক্টোবর ২০২৬`). Phone numbers, NIDs, record numbers and ledger addresses stay in English digits; `latinDigits()` reads Bengali digits typed into a field.
- People's own writing (names, notes, addresses) and raw ledger values are marked `translate="no"`: they stay as written.
- One word per idea in each language (for example booking, not reservation; বীমা, not বিমা); a test rejects the retired words. The terms, the rules and open questions for the reviewer are in [docs/bengali-glossary.md](docs/bengali-glossary.md).

## Design

The theme is in [src/index.css](src/index.css): WeGro's palette as `--wegro-*` colours, and the tokens screens use (`primary`, `brand`, `success`, `warning`, `danger`, `neutral`, `muted`, and their `-soft` and `-on-soft` pairs). Use the tokens, never raw colours: each text colour is noted in the CSS with its contrast, at least 4.5:1 for normal text.

- Type: Manrope, with Noto Sans Bengali for Bengali letters.
- Touch: every control is at least 44 px each way on a phone, links inside running text excepted. A link that opens a card covers the whole card (`after:absolute after:inset-0`).
- Pieces in [src/components](src/components): `PageHeader`, `StatCard`, `StatusPill` (always a word with the colour), `StepIcon`, `PersonCell`, `SearchBox`, `Pager`, `LoadingState`, `EmptyState`, `ErrorState`, `Logo`. `/design` shows them in development.

## Offline and installable

The production build is an installable app (`vite-plugin-pwa`, configured in [vite.config.ts](vite.config.ts)). `npm run dev` leaves the offline worker out; check offline behaviour with `npm run build && npm run preview`.

- Without internet the app still opens: its own files are kept on the device, and so is the catalog. Nothing else from the API is cached, so people's and money data never stay on a shared phone.
- Opening offline enters the account of the person last signed in on the device (their id, role and status only, no token) and reconnects once online. A sign-out made offline is completed the next time the device is online.
- A new version shows "A new version of WeGro is ready" with Reload; open apps check every hour.

## Speed

NFR-4 asks for pages that open in under 2 seconds. `npm run e2e:speed` checks it on the production build, on desktop and on a phone slowed to 4G outside the cities (150 ms round trips, 1.6 Mbit/s) with a 4× slower processor. Last measured (28 Oct 2026): reopening the app took at most 0.6 s on desktop and 1.9 s on that phone (the staff dashboard is the slowest); moving between pages took at most 1 s.

What keeps it fast, and should be kept:

- Every page is its own chunk (TanStack Router `autoCodeSplitting`), loaded when first opened or when a link is pointed at.
- At start-up ([src/app/startup.ts](src/app/startup.ts)) the session is renewed while the language and the first page's code load, and the frame's data (who you are, the unread count, the catalog) is asked for as soon as the session is known. A route can ask for its page's data in a `loader` (the dashboard does).
- The backend compresses its answers (not sign-in and session answers).
- Formatters are made once, not per figure; long pages lay out lower sections only when scrolled near (`content-visibility: auto`).

## Tests

**Unit and page tests** (`npm test`, Vitest): page tests run in jsdom with Testing Library through [src/test/render.tsx](src/test/render.tsx) (the app's store, a memory router, a fake server per test); everything else runs in Node. They need nothing running.

**End-to-end** (`npm run e2e`, Playwright, [e2e/](e2e)): a real browser against the running dev stack, desktop (1280 px) and phone (390 px), one test at a time. About 25 minutes for the full run.

| File | What it checks |
|---|---|
| `onboard.spec.ts` | An admin registers a seller and verifies them |
| `exchange.spec.ts` | The demo seller's sell order (a fresh receipt and ask, set up through the API) waits on the product's book; the seller lands on their dashboard, which lists it, opens the order and cancels it |
| `collect.spec.ts` | The demo seller asks to collect a fresh 200 kg receipt (set up through the API) and reads the gate code; the operator hands over 100 kg with it, which closes the collection, and the other 100 kg stay on the receipt |
| `market.spec.ts` | Crop through the whole exchange on the screens: the inspector checks the demo seller's crop and issues its QC, in Bengali; the operator takes it in against the QC (the seller found by phone); the seller chooses For Sale and sells it at the day's price; the demo buyer, in Bengali, buys it, sends a cash proof that Accounts accepts on Buyer Payments, opens the trade and the new receipt, and asks to collect; the operator hands it all over with the buyer's gate code; the seller sees the sale filled, and Accounts pays them out. Each dialog and page on the way passes axe (and on the phone 44 px targets), the Bengali ones show no English, and neither side ever sees the other's name. Set up through the API: a product at the demo site with an empty book (so the two orders meet) and its price for the day |
| `lenders.spec.ts` | The super admin registers a staff member at the sample partner bank; the demo lender, who works there too, sees the newcomer among its staff |
| `loans.spec.ts` | The demo seller applies to Bangladesh Krishi Bank from a fresh New Loan receipt; the bank's staff member approves it, then marks it repaid, and the receipt is For Sale again. Then a WeGro application: Operations records it, CRM offers less than asked, the seller accepts, and Accounts disburses it |
| `settlements.spec.ts` | Output offers ৳30 a kg for a seller's outside WeGro loan of 10,000 on a fresh 1,000 kg Loan Settlement receipt; the seller asks ৳32, Output accepts and confirms (WeGro takes 400 kg with its 1% commission, ৳2,672 over for Accounts in Settlement Payouts, 600 kg stays For Sale) and returns another receipt to its seller, who must choose again; then Output pays off the seller's running WeGro loan with another receipt, picking it, the seller accepts and Output confirms: the loan is repaid and its crop For Sale again; then an admin sells and collects WeGro's own crop |
| `accessibility.spec.ts` | axe (WCAG 2.1 AA) on the sign-in page and the public price pages in both languages and on every role's menu pages and one record of each kind, in the light theme and again in the dark one; on the phone also 44 px targets and no sideways scrolling |
| `bengali.spec.ts` | The same pages in Bengali, the public price pages too: no English sentence or English dictionary string shows, nothing scrolls sideways |

The checks themselves (axe, small targets, English in Bengali) live in [e2e/checks.ts](e2e/checks.ts), so the stories run them on the dialogs and records the sweeps cannot reach.
| `speed.spec.ts` | Run by `npm run e2e:speed` only (above) |

Before running them:

1. The dev stack running (chain, backend, and `npm run dev`), with `DEMO_MODE=true` and the sample data loaded (`npm run data:reset … --seed`): the tests sign in as each role's demo account and use the sample products, receipts and orders.
2. The Playwright browser, once: `npx playwright install chromium`. On Ubuntu 26.04, which Playwright does not list yet, use `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 npx playwright install chromium`.
3. To include the super admin, export `E2E_SUPER_ADMIN_PASSWORD` (and `E2E_SUPER_ADMIN_PHONE` if not `01711000000`); without it those tests are skipped. Keep it out of the repository.

Notes:

- Sign-ins are paced under the backend's limit of 10 a minute, so runs take a while; that is why there is one worker.
- Each run adds its own records (receipts, orders, proofs, loans and people tagged with the run), so the tests can run again on the same data.
- Demo accounts remember their language; the tests set the one they expect at each sign-in (signing in from the English sign-in page, and signing out in either language).
- A failure leaves a screenshot, the page as text and a trace in `e2e-results/`; the HTML report is in `e2e-report/` (`npx playwright show-report e2e-report`). Both are ignored by git and by the dev server's reload.
- Run part: `npx playwright test e2e/exchange.spec.ts --project=phone`, or `-g "seller"`.

### Coverage

`npm run test:all:cov` runs the unit tests with coverage (`npm run test:cov`, into `coverage/unit`), then the end-to-end suite with the browser recording which code runs (`npm run e2e:cov`, `E2E_COVERAGE=1`, into `coverage/e2e-raw`), and merges the two with [scripts/coverage-report.mjs](scripts/coverage-report.mjs): the totals, every line no test runs, and the floor. Generated code (the route table, and the API client in `src/api/generated`) is not counted, nor are the shadcn components no page uses yet (`calendar`, `pagination`, `popover`, `scroll-area`, `skeleton` in `src/components/ui`; take one off the list in the script once a page uses it). The browser's coverage is mapped back to the source files with the same converter Vitest uses, onto the code the unit run lists (every file under `src/`); what the dev server adds for itself (hot reload, rewritten imports) is left out. Vitest runs without the router plugin (the route table is generated already): the plugin rewrites each route file, which puts its lines in the wrong place, so each route's code is counted as written. The run needs the dev stack, as `npm run e2e` does, and gives each test 4 minutes instead of 2, since recording slows the browser.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Every API call fails with 502 or "Can't reach WeGro" | The backend is not running on :3000, or `BACKEND_URL` points elsewhere |
| The type check fails after a backend change | Run `npm run api:generate` with the backend running, then word any new code in `en.ts` and `bn.ts` |
| e2e tests stop at sign-in | Demo mode is off, or the sample data was not loaded, or `E2E_SUPER_ADMIN_PASSWORD` is wrong |
| `npx playwright install` fails on Ubuntu 26.04 | Use the `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64` form above |
| The preview shows an old version | The offline worker kept it: Reload in the prompt, or clear the site's data in the browser |
