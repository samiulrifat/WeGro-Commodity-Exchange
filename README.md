# Commodity Exchange (prototype)

A blockchain-backed exchange for trading crops. Sellers deposit crop in an approved warehouse and get a receipt on the ledger; the receipt is what is traded, and whoever holds it owns the crop. Every business fact is written to smart contracts, so any record can be checked against the ledger.

**Status: the first version and the reviewers' corrections are complete (2026-12-17).** It was copied on 2026-11-26 from WeGro's crop-financing platform, keeping the shared platform, catalog, warehouses and receipts, and leaving project financing out. Today it works like this:
- **Roles:** nine of them: buyer, seller, quality inspector, warehouse operator, Accounts, lender (a partner bank's staff), admin, auditor and super admin.
- **Products:** standard products, each one crop of one quality at one warehouse, with versioned trading terms on the ledger.
- **Intake:** an inspector checks the crop and issues a QC (quality certificate). The inspector also sets how many kg fit in one warehouse unit for this crop (10 to 200), and the weight fills whole units of it. An operator takes it in against the QC into lots of ten units, and the receipt is issued at once, in units of that size. The seller then chooses what the crop is for: For Sale, New Loan or Loan Settlement.
- **Trading:** an order book per product. Limit orders (a bid for any whole kg, an ask in whole units of its receipt), within each product's tick and daily price limit, meet at once, best price first. Buyers and sellers never learn who is on the other side.
- **Payment:** a match waits up to 5 days for the buyer to pay WeGro and upload proof. Once Accounts accepts it, the kilograms move to a new receipt for the buyer. Unpaid trades lapse and the crop goes back to the seller.
- **Seller payouts:** each paid trade has a Realized Payable, less a 1% commission (set by the super admin) and any Other Costs. Accounts pays the Final Payable into the seller's verified bank account.
- **Loans:** WeGro and partner banks lend against pledged receipts, mark loans repaid, or take the crop on default. WeGro's Output team agrees a price with the seller to settle their WeGro loan with crop, taking only the whole units of the receipt needed, with WeGro's commission; Accounts pays the seller what is over.
- **A lender's own crop:** what WeGro takes in a settlement, and what a bank claims on a default, is For Sale in the lender's own section: WeGro's Receipts for admins and the super admin (auditors look), Our Bank's Receipts for a bank's staff. They sell it on the exchange and collect it by someone they name. WeGro's own sales take no commission and pay nobody out; a bank is paid like a seller, into its bank account.
- **Collection:** a receipt's holder collects in whole units of the receipt against a code sent by SMS, entered at the gate.
- **Around it:** prices are public; simple surveillance rules flag unusual trading for the auditors; every role has a dashboard; everything is in English and Bengali, in light or dark.

It has a 90-day sample market, end-to-end stories in both languages, a load test (see [backend/README.md](backend/README.md#load-test)) and an overview for partners, [Commodity-Exchange-Platform-Overview.pdf](Commodity-Exchange-Platform-Overview.pdf). How it was built, item by item (phases 1 to 9 by 2026-12-09, then the corrections in phase 10), is in [TODO.md](TODO.md).

[PLAN.md](PLAN.md) describes what the exchange is, what happens on it, what is out of scope, the open decisions and the order of work.

It uses made-up data only: no real money, no cryptocurrency.

| Folder | What | Stack |
|---|---|---|
| [`backend/`](backend/README.md) | REST API, ledger connection, event copy, background jobs, data tools | NestJS, TypeORM, PostgreSQL, ethers |
| [`contracts/`](contracts/README.md) | The ledger contracts and their tests | Solidity, Hardhat 3, OpenZeppelin |
| [`frontend/`](frontend/README.md) | The web app, in English and Bengali, on desktops and phones | React, Vite, TanStack Router, Redux Toolkit, Tailwind, shadcn/ui, i18next |

## Quick start

Requires Node.js 22 or newer and PostgreSQL, installed directly (no Docker).

```bash
# 1. Database: its own, never WeGro's commodity_db
sudo -u postgres psql -c "CREATE USER commodity_user WITH PASSWORD 'choose_a_password';"   # skip if WeGro already made it
sudo -u postgres psql -c "CREATE DATABASE commodity_exchange_db OWNER commodity_user;"

# 2. Dependencies
(cd contracts && npm install)
(cd backend && npm install)
(cd frontend && npm install)

# 3. Settings: copy, then fill in the database URL, the three secrets and the
#    key phrase, as described in backend/README.md
cp backend/.env.example backend/.env

# 4. Local chain (own terminal; leave it running)
cd contracts && npx hardhat node --network devChain

# 5. Deploy, build the database, create the super admin (you type the password
#    twice), load sample data
cd backend && npm run data:reset -- --yes --name "Your Name" --phone 01711000000 --seed

# 6. Run
cd backend && npm run start:dev      # API on http://localhost:3000/api, docs on /docs
cd frontend && npm run dev           # http://localhost:5173
```

After the first setup, one command starts whatever is down: `npm run dev` here at the root (`npm run dev:stop` stops it all). Logs are in `~/.local/state/commodity-exchange-dev`. The chain it starts is Anvil (installed with the contracts' dev dependencies), which saves its whole state to `~/.local/state/commodity-exchange-dev/chain-state.json` every 30 seconds and when stopped, and loads it on the next start: **your work carries on across restarts and reboots**. Only when there is no saved chain (the first start, or after `npm run dev:reset`, which throws it away on purpose) does the script start a new chain and reset the dev data with the sample data, **wiping anything you added**. A new chain starts 91 days back: the sample data enters 90 days of the market's past day by day (trades, price history, harvests, collections), then brings the clock to today and enters today's stories (their orders end within 29 days). It takes several minutes; a saved chain's clock moves up to real time when it is loaded. (The manual step 4 above uses Hardhat's chain instead, which keeps nothing when it stops.) It needs the super admin's password in a git-ignored `.env.local` at the root:

```
SUPER_ADMIN_PASSWORD=...
```

Signing in: the super admin uses the phone and password from step 5. Step 5 also writes every sample person's one-time password to `backend/sample-credentials-<time>.csv` (readable only by you, ignored by git). For demos, set `DEMO_MODE=true` in `backend/.env` as well: the sign-in page then has a Demo tab with one ready-made account per role and no password. The end-to-end tests need it.

## Tests

| Where | Command | Needs |
|---|---|---|
| contracts | `npx hardhat test` | nothing |
| backend | `npm test` (unit), `npm run test:e2e` (HTTP pipeline) | nothing |
| backend | `npm run test:chain` (every module end to end) | the database (the tests start their own chain on port 8546) |
| frontend | `npm test` (unit and page tests), `npm run typecheck`, `npm run lint` | nothing |
| frontend | `npm run e2e` (main stories, accessibility and Bengali checks in a browser) | the whole stack running with `DEMO_MODE=true` and the sample data; see [frontend/README.md](frontend/README.md#tests) |
| frontend | `npm run e2e:speed` (every page under 2 seconds, on desktop and a slow phone) | the backend running; it builds and serves the app itself |
| backend | `npm run load` (a throwaway load test, stepping up to 800 people; `LOAD_STAGES` names a shorter schedule) | the database and at least 10 GB free disk; it starts its own chain and backend; see [backend/README.md](backend/README.md#load-test) |

## Where things are explained

- Setting up and running the backend, every setting, importing WeGro's records, sample data, resets, jobs, audits, troubleshooting: [backend/README.md](backend/README.md)
- The contracts, deploying them, and changing them: [contracts/README.md](contracts/README.md)
- The web app: running it, who sees what, language, design, offline use, speed and its tests: [frontend/README.md](frontend/README.md)
- The overview for partners and investors, and how to rebuild it (`npm run overview -- --shots` in `frontend`, with the dev stack running): [frontend/docs/overview/](frontend/docs/overview/overview.html)
- The Bengali wording and how to review it: [frontend/docs/bengali-glossary.md](frontend/docs/bengali-glossary.md)
- Every API route with its request and response: the interactive docs at http://localhost:3000/docs while the backend runs
