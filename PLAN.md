# Commodity Exchange: what we are building

A blockchain-based exchange where crops are bought and sold through warehouse receipts. A seller stores crop in an approved warehouse and gets a receipt on the ledger. The receipt is what is traded: whoever holds it owns the crop and can collect it. Buyers and sellers post bids and asks, the exchange matches them automatically, and money and receipt swap in the same instant. Prices are public; who traded with whom is not.

The first version is **spot trading**: buy now, pay now, collect when you like. The model is the Ethiopia Commodity Exchange.

This folder started on 2026-11-26 as a copy of WeGro's crop-financing platform (`/home/rifraff/commodity-platform`, which stays untouched), keeping the shared platform, catalog, warehouses and marketplace, and leaving project financing out. All nine steps of section 7 were done by 2026-12-09: the first version is complete, with a 90-day sample market, a load test and a reviewed Bengali text. Its overview for partners is [Commodity-Exchange-Platform-Overview.pdf](Commodity-Exchange-Platform-Overview.pdf).

---

## 1. Who is in it

| Who | What they do here |
|---|---|
| **Seller** | Deposits crop at a warehouse, gets a receipt, posts asks, withdraws the money from sales. Signs up themselves (a farmer, a trader, a miller). |
| **Buyer** | Pays money into their exchange account, posts bids, receives receipts, resells them or collects the crop. Signs up themselves. One account can be both buyer and seller. |
| **Warehouse operator** | Works at one approved warehouse. Weighs and checks crop at intake, issues receipts, re-checks stored crop, hands crop over at collection. |
| **Quality inspector** | Confirms each intake the operator records, so one person can never create a receipt alone. Who this is (an exchange employee, a government grader, a second operator) is open: section 6, question 3. |
| **Accounts** | Records money arriving in and leaving the exchange's bank accounts, each in one step matched to the bank statement (two people at first; one since 2026-12-08), and reconciles the balances daily. |
| **Admin** | Defines the standard products, approves warehouses and assigns operators, sets fees and price limits, handles disputes. |
| **Auditor** | Reads everything, checks records against the ledger, receives market surveillance alerts. |
| **Super admin** | Creates staff, and holds every office power. Never acts as a buyer, seller or operator. |

WeGro's other roles (investor, farmer as a project owner, field officer, supplier, insurer, bank, operations) have no job here and were removed on 2026-11-30 (TODO item 12). Whether trading goes through registered trading members instead of directly waits on section 6, question 2.

---

## 2. What happens on the platform

### 2.1 A product is defined

Before anything is traded, an admin defines a **standard product** in the catalog, for example:

> **Paddy BRRI-28, Bogura** — moisture at most 14%, foreign matter at most 1%, lot = 1 tonne, price quoted per kg, tick ৳ 0.10, deposited and collected at the Bogura warehouse.

Each product sets:
- the crop and variety, and the **quality limits** a deposit must meet (a different quality is a different product, never a grade field)
- the **unit** prices are quoted in. Every product's **lot** is 1 tonne, as in the warehouse (2.2); trading is in multiples of 100 kg (2.4)
- the **tick** (smallest price step)
- the **approved warehouses** where it can be deposited and collected
- a **daily price limit** (for example ±10% of the previous day's closing price), outside which orders are refused

Only storable crops and spices are traded: perishable produce cannot sit in a warehouse, so it has no receipt and no place here.

### 2.2 The seller deposits crop

1. The seller brings crop to an approved warehouse.
2. The **operator** weighs it, takes samples and records a reading for each of the product's quality limits, on the ledger as a pending intake. Crop that fails is either refused or recorded as a different product at that warehouse whose limits it meets. The operator also records which lots the crop goes into: partly filled lots of that product first, then empty ones.
3. An **inspector** of that warehouse confirms the intake on the ledger, or rejects it with a reason. The same person can never record and confirm. Only then is **one receipt issued on the ledger** for the full weight, owned by the depositor: product, warehouse, kilograms, intake date, storage term, and a fingerprint of the intake record (readings and lot placements included).
4. The seller sees the receipt in their account. Anyone can check a receipt's status on the public receipt check page (carried over from WeGro), without seeing who owns it.

The receipt is now the crop. The warehouse cannot release that crop to anyone but the receipt's holder.

**Lots, units and the lot register.** Every warehouse is made of lots of 1 tonne, each split into 10 units of 100 kg; the admin gives a warehouse's size as its number of lots. A unit holds one owner's crop of one product, so one lot may hold several owners' crop and several products, unit by unit. Crop comes in only in multiples of 100 kg, and fills free units of partly used lots first, then empty lots; an intake that does not fit is refused. 5,300 kg of maize takes 53 units: five whole lots and 3 units of a sixth, whose other 7 units may hold, say, another depositor's 700 kg. Operators and inspectors keep a register of their warehouse's lots, showing which receipt each unit belongs to (staff see names). When part of a receipt is sold, nothing moves in the warehouse: the register moves those units to the buyer's new receipt. The register is kept by the backend; the ledger holds ownership, by receipt.

### 2.3 The buyer pays money in

Trading uses money already in the exchange, so a trade can never fail for lack of payment.

1. The buyer transfers money to one of the exchange's bank accounts and uploads the proof (bank, branch, reference, or cash), as WeGro's payment proofs work today.
2. One Accounts person matches it to the bank statement and records it. No second person is needed.
3. The buyer's **cash balance on the ledger** goes up by that amount, in poisha. The bank reference goes on the ledger only as a fingerprint.

### 2.4 Orders go into the order book

- Amounts are in multiples of 100 kg (one warehouse unit).
- A **bid** says "buy N kg of this product at up to this price". Placing it **locks** the money for it, plus the buyer's fee, in the buyer's balance.
- An **ask** says "sell N kg at no less than this price, and no less than M kg to any one buyer". The seller chooses that **minimum** M, also a multiple of 100 kg. Placing it **locks** those kilograms of the seller's receipt. When what is left of an ask is below its minimum, a buyer may still take all of what is left.
- Orders are **limit orders**, in multiples of 100 kg, at prices on the tick and within the day's price limit. Each stays until it is filled, cancelled or reaches the end date its owner chose. Cancelling unlocks what is left.
- The **order book** for each product is visible to everyone: prices and quantities at each level, never names.

### 2.5 Orders match, and the trade settles at once

When a new order meets one already in the book, the ledger matches them **by best price, then by who came first**. The trade happens at the price of the order that was waiting. One order can fill against several, and part of an order can fill while the rest waits. A bid filled from several sellers gives the buyer one receipt for each, never one mixed receipt.

In **the same ledger transaction** as the match:
- the buyer's locked money moves to the seller's balance, less the seller's fee
- both fees go to the exchange
- the sold kilograms split off the seller's receipt into a new receipt owned by the buyer

Nobody approves the trade, and nobody can stop it half done: either everything moves or nothing does (delivery against payment). Both sides see the exchange as their counterparty, never each other. An order never matches another order of the same account.

Fees stay as WeGro's slabs: a fixed amount per trade chosen by its value, on both sides, set by the super admin, and each trade keeps the fee from when it happened.

### 2.6 After the trade

The buyer now holds a receipt and can:
- **sell it again** by posting an ask, as often as they like while the storage term lasts
- **collect the crop**: request release of some or all of a receipt's kilograms, in whole 100 kg units. The kilograms are set aside at once and whoever collects (the holder or someone they name) gets a code by SMS. The site's operator enters the code at the gate with what was handed over (less than asked is allowed), which closes those kilograms on the ledger there and then. A disputed collection goes to an admin.

Before a receipt's storage term ends, the operator re-checks the crop and extends the term, or the holder must collect. A receipt past its term cannot be traded.

### 2.7 The seller takes money out

1. The seller asks to withdraw an amount to their verified bank account. The ledger locks that amount at once.
2. One Accounts person pays it and records the payment reference. No second person is needed.
3. The balance goes down on the ledger, with the reference stored as a fingerprint.

The total of everyone's balances on the ledger must always equal what the exchange holds in its bank accounts for traders. Accounts reconcile it daily, and the auditor can see the result.

### 2.8 Prices are public

A **price page, open without signing in**, shows for each product:
- last price, change from the previous close, day's high and low, volume traded
- best bid and best ask, and the top levels of the order book
- price history by day (open, high, low, close, volume)

Every price comes from trades on the ledger, so anyone can check it.

### 2.9 The market is watched

Simple rules, each explainable in one sentence, raise **surveillance alerts** to the auditor:
- a trade far from the recent market price
- two accounts that keep trading with each other (possibly the same person)
- a sudden price move within a short time
- one account holding most of a product's receipts or orders

An alert is a flag for a person to look at, not an automatic block.

### 2.10 Around all of it

Carried over from WeGro and kept working throughout:
- **Notifications** for each step: receipt issued, order filled (fully or partly), order expired, money credited, withdrawal paid, collection ready, alert raised. The person who did the action is not notified, except of their own order filling: both sides of a trade are told.
- **Dashboards** per role, **audit** history checked against the ledger, **system status**.
- **English and বাংলা** everywhere, with Bengali digits and ৳ amounts.

---

## 3. Rules that hold everywhere

- Everything that changes hands (receipts, orders, trades, money in and out) is on the ledger.
- **No one person alone can create or release crop.** An intake needs an operator and a different inspector; crop leaves only against the code sent to whoever collects. Each money entry is matched to the bank statement by Accounts, and the balances are reconciled daily against the bank.
- Money on the ledger is whole poisha. Bank and payment references are stored only as fingerprints.
- Buyers and sellers never learn each other's identity, enforced in the API, not just on screen. Staff see names.
- Each person has their own ledger key, held by the platform. Contracts identify people by participant id.
- Quality is a separate product, never a grade field.
- Errors and notifications travel as codes and are translated in the app.
- The frontend keeps WeGro's look: same shell, components, brand, theme and language switch. New screens (order book, price page, balances) are built from those parts.
- Every list has a search box with a Find button.

---

## 4. What changes from WeGro's code

| Area | What happens to it |
|---|---|
| Sign-in, people, roles, keys, consent, revoking access | Kept as it is. |
| Audit, notifications, dashboard, jobs, system status | Kept, with the project parts cut out. |
| Catalog | Kept, extended with lot size, tick, quality limits, approved warehouses and price limits. Inputs, farm-update types and weather events go. |
| Warehouses and receipts | Kept, but receipts are issued to whoever deposits (not a project's farmer), need an inspector's confirmation, can be traded again after a sale, and are released only with the holder's confirmation. Buy-back by WeGro goes. |
| Bank accounts, bank list, payment accounts, payment proofs | Kept, used for paying money in and taking it out. |
| Listings, offers, admin-approved deals, buyer requests, deal payments | **Replaced** by the order book, cash balances and settlement at match. Removed once the order book works. |
| Listings without a receipt (perishables, outside sellers' goods) | Go: everything traded is in a warehouse. |
| Fee slabs | Kept, charged per trade on both sides. |
| Projects, vouchers, farm updates, insurance, settlement, track records | Not in this platform at all. ConsentRegistry, which only shares farmers' track records with banks, goes with them (to confirm). |

---

## 5. Not in this platform, or not yet

**Never here** (it stays in WeGro): project funding and bookings, input vouchers, field officers' farm updates, crop insurance, profit split and payouts, track records, WeGro buying back crop.

**Not in the first version**, only if decided later:
- forward and futures contracts, margin, daily settlement of positions
- banks lending against receipts (pledging)
- trading members or brokers acting for others
- storage fees charged through the ledger
- any link with WeGro's platform, such as WeGro's harvests sold here

---

## 6. Decisions still open

Put to the user's senior on 2026-11-26. On 2026-11-28 the user adopted the "assumed for now" answers below for building; the licence question stays open.

| # | Question | Assumed for now | What changes if not |
|---|---|---|---|
| 1 | Spot only, or forwards and futures too? | Spot only. | Margin, positions and daily settlement get added later. |
| 2 | Who trades: anyone directly, or only registered trading members? | Directly, as the copied sign-up already works. | A member role trades for clients; clients' accounts sit under a member. |
| 3 | Which crops first, and who certifies warehouses and checks quality? | A few storable crops (paddy, wheat, maize, spices); the inspector role as above. | The intake confirmation step and who can hold the inspector role. |
| 4 | Licence from BSEC, or partner with an existing exchange? | Built as a prototype either way. | A partner may set its own rules for products, fees and settlement. |
| 5 | WeGro's platform: separate, or feeding harvests in? | Separate. | A link where WeGro's receipts arrive here as deposits. |
| 6 | One order book per product across all its warehouses, or the warehouse as part of the product? | The warehouse location is part of the product (like quality), so a buyer knows where they collect. | Buyers might receive crop at any approved warehouse. |

---

## 7. Order of work

All nine steps are done (2026-12-09). One step at a time, each finished with tests at the coverage floors (100% lines, 90% branches), English and Bengali text, and sample data. [TODO.md](TODO.md) breaks these steps into numbered items to tick off.

1. **Cut the copy free of projects.** Remove every link to the left-out parts (find them with the TypeScript and Solidity compilers), take `projectId`, `saleIncome`, `buyBackIncome` and `openReceipts` out of the contracts, replace the old migrations with one fresh migration, and regenerate the contract bindings and API client. Done when it builds, runs and passes its tests with the marketplace working as in WeGro, minus projects.
2. **Settle section 6** and write the step-by-step TODO.md for the steps below.
3. **Standard products and receipts:** lot size, tick, quality limits, approved warehouses, price limits; receipts for any depositor, confirmed by an inspector, tradable again after a sale.
4. **Cash balances:** paying in and taking out, each one Accounts step (two people at first; one since 2026-12-08), and the daily reconciliation.
5. **The order book, matching and settlement at match**, on the ledger. Then the old listings, offers, deals and buyer requests are removed.
6. **Collection** with the holder's confirmation, re-checks and storage terms.
7. **The public price page.**
8. **Surveillance alerts.**
9. **Sample data, load test and Bengali review** of the whole platform.

---

## 8. Working in this folder

- `contracts/`: Hardhat 3, Solidity 0.8.34, evmVersion "paris". Tests: `npx hardhat test solidity`. After a contract change, run `npm run contracts:sync` in `backend`.
- `backend/`: NestJS, TypeORM and Postgres, one folder per module. Tests: `npm test`, `npm run test:chain`, `npm run test:all:cov`. New migrations: `npm run migration:generate --name=X`, renamed to the next sequence number, then `npm run migration:run`.
- `frontend/`: React 19, Vite, TanStack Router, Redux Toolkit and RTK Query (no Axios), oxlint and Prettier. Tests: vitest and Playwright. With the backend running, `npm run api:generate` refreshes the API client.
- Root: `npm run dev`, `npm run dev:stop` and `npm run dev:reset`. The chain saves to `~/.local/state/commodity-exchange-dev/`.
- The database is `commodity_exchange_db`, never WeGro's `commodity_db`. It uses the same ports as WeGro (8545, 3000, 5173), so run one at a time.
- Secrets stay in `backend/.env` and the root `.env.local`; never print them.
- The user commits; nothing is committed or pushed for them.
