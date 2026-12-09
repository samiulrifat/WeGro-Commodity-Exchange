# Commodity Exchange (prototype)

A blockchain-backed exchange for trading crops. Sellers deposit crop in an approved warehouse and get a receipt on the ledger; the receipt is what is traded, and whoever holds it owns the crop. Every business fact is written to smart contracts, so any record can be checked against the ledger.

**Status: the first version is complete.** It was copied on 2026-11-26 from WeGro's crop-financing platform, keeping the shared platform, catalog, warehouses and receipts, and leaving project financing out. As of 2026-11-29 it built, ran and passed its tests with WeGro's marketplace, which phase 5 has since replaced. Since TODO items 12 and 13 it has the exchange's eight roles: buyer, seller, warehouse operator, quality inspector, Accounts, admin, auditor and super admin. Since TODO items 14 and 15 (2026-12-01) it has standard products: one crop of one quality at one warehouse, with versioned trading terms on the ledger. Since phase 3 (TODO items 16 to 19, 2026-12-02), crop is taken in by two people (an operator records it against the product's quality limits, an inspector confirms it) into warehouses of 1-tonne lots of ten 100 kg units, with a register of whose crop each unit holds; storage terms are extended the same way, and part of a receipt can pass to a new holder as a receipt of their own. Since phase 4 (TODO items 20 to 24, 2026-12-03), every buyer and seller has a cash balance with the exchange on the ledger: they pay in with proof and take money out to their verified bank account, each in one Accounts step (two people at first; one since 2026-12-08), and Accounts reconciles the balance bank accounts against the ledger. Since phase 5 (TODO items 25 to 30, 2026-12-05), trading is on an order book per standard product: buyers bid and receipt holders ask with limit orders in whole 100 kg units, within each product's tick and daily price limit; orders meet at once, best price first, and each trade settles on the ledger in the same transaction, moving the buyer's money to the seller (each side paying a fixed fee by the trade's size) and the kilograms into a new receipt for the buyer. Buyers and sellers never learn who is on the other side. The old marketplace (listings, offers, deals, buyer requests and deal payments) is gone. Since phase 6 (TODO items 31 and 32, 2026-12-07), a receipt's holder collects crop from the warehouse in whole 100 kg units: the kilograms are set aside at once, whoever collects gets a code by SMS, and the site's operator enters it at the gate with what was handed over (less than asked is allowed), which closes it on the ledger there and then; an admin settles disputes. Since phase 7 (TODO items 33 and 34, 2026-12-07), prices are public: a price board open without signing in, and each product's chart of daily closes and volume in the app. Since phase 8 (TODO items 35 and 36, 2026-12-08), simple surveillance rules flag unusual trades, price moves and holdings for the auditors. Phase 9 (TODO items 37 to 42, 2026-12-09) finished the first version: a 90-day sample market, a dashboard for every role, end-to-end stories in both languages, a reviewed Bengali text, a load test (see [backend/README.md](backend/README.md#load-test)) and an overview for partners, [Commodity-Exchange-Platform-Overview.pdf](Commodity-Exchange-Platform-Overview.pdf). How it was built, item by item, is in [TODO.md](TODO.md).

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
| backend | `npm run load` (a throwaway load test, stepping up to 800 people) | the database and at least 10 GB free disk; it starts its own chain and backend; see [backend/README.md](backend/README.md#load-test) |

## Where things are explained

- Setting up and running the backend, every setting, importing WeGro's records, sample data, resets, jobs, audits, troubleshooting: [backend/README.md](backend/README.md)
- The contracts, deploying them, and changing them: [contracts/README.md](contracts/README.md)
- The web app: running it, who sees what, language, design, offline use, speed and its tests: [frontend/README.md](frontend/README.md)
- The overview for partners and investors, and how to rebuild it (`npm run overview -- --shots` in `frontend`, with the dev stack running): [frontend/docs/overview/](frontend/docs/overview/overview.html)
- The Bengali wording and how to review it: [frontend/docs/bengali-glossary.md](frontend/docs/bengali-glossary.md)
- Every API route with its request and response: the interactive docs at http://localhost:3000/docs while the backend runs
