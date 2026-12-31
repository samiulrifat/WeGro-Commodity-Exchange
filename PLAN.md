# Commodity Exchange: what we are building

A blockchain-based exchange where crops are bought and sold through warehouse receipts. A seller brings crop to an approved warehouse. An inspector checks it and an operator takes it in, and the seller gets a receipt on the ledger. The receipt is what is traded: whoever holds it owns the crop and can collect it. Buyers and sellers post bids and asks, and the exchange matches them automatically. The buyer pays WeGro, and once Accounts confirms the payment the crop is theirs. WeGro then pays the seller, less its commission. A seller can also borrow against a receipt, from WeGro or a partner bank, or settle a WeGro loan with crop. Prices are public; who traded with whom is not.

The first version is **spot trading**: buy now, pay within days, collect when you like. The model is the Ethiopia Commodity Exchange.

This folder started on 2026-11-26 as a copy of WeGro's crop-financing platform (`/home/rifraff/commodity-platform`, which stays untouched), keeping the shared platform, catalog, warehouses and marketplace, and leaving project financing out. All nine steps of section 7 were done by 2026-12-09. On 2026-12-12 the user's reviewers asked for corrections: quality checks before intake, the seller's choice of what crop is for, WeGro-style trade payments with a commission and seller payouts, and loans against receipts. Those were built by 2026-12-17 (step 10). Section 9 lists what they replaced. The overview for partners is [Commodity-Exchange-Platform-Overview.pdf](Commodity-Exchange-Platform-Overview.pdf).

---

## 1. Who is in it

| Who | What they do here |
|---|---|
| **Seller** | Brings crop to a warehouse and gets a receipt, then chooses what it is for: for sale, a new loan, or settling a WeGro loan. Posts asks and is paid for each sale into their verified bank account. Signs up themselves (a farmer, a trader, a miller). |
| **Buyer** | Posts bids, pays WeGro for each trade and uploads the proof, and then holds the receipt: they resell it or collect the crop. Signs up themselves. One account can be both buyer and seller. |
| **Quality inspector** | Works at one or more warehouses. Checks the crop before it is taken in: weighs it, records a reading for each quality limit, and issues a QC (quality certificate) on the ledger. Re-checks stored crop. |
| **Warehouse operator** | Works at one approved warehouse. Takes crop in against the seller's QC, placing it in lots, and issues the receipt. Hands crop over at collection. |
| **Accounts** | Checks buyers' payment proofs against the bank statement, records refunds, and pays sellers their Final Payable. Acts for WeGro as a lender: disburses WeGro's loans once their terms are agreed (or sends them back to CRM), marks them repaid, and pays sellers what their crop was worth beyond the loan it settled (Settlement Payouts). |
| **Operations** | WeGro office staff. Records each new application for a WeGro loan and sends it to CRM. Sees only WeGro's loans. |
| **CRM** | WeGro office staff. Sets the terms of each WeGro loan application Operations recorded (the amount, up to what was asked; the yearly rate; the due date), or declines it. Sees only WeGro's loans. |
| **Output** | WeGro office staff. Settles WeGro loans with crop: offers the seller terms for their Loan Settlement receipt, answers a higher price they ask, confirms what both agreed, or returns a receipt to a seller who owes WeGro nothing. Opens those receipts, WeGro's loans and the market's prices. |
| **Lender** | A partner bank's staff, each at one bank. They decide their bank's loan applications, mark loans repaid, and claim crop on default. |
| **Admin** | Defines the standard products, approves warehouses and assigns their staff, sets price limits, handles disputes. |
| **Auditor** | Reads everything, checks records against the ledger, receives market surveillance alerts. |
| **Super admin** | Creates staff, registers partner banks, sets the commission rate, and holds every office power. Never acts as a buyer, seller or operator. |

WeGro's other roles (investor, farmer as a project owner, field officer, supplier, insurer) have no job here and were removed on 2026-11-30 (TODO item 12). Operations came back on 2026-12-29 with a new job, with CRM, for WeGro's loans (TODO item 56), and Output followed for loans settled with crop (TODO item 57); all three are registered by the super admin, who holds their powers. Whether trading goes through registered trading members instead of directly waits on section 6, question 2.

---

## 2. What happens on the platform

### 2.1 A product is defined

Before anything is traded, an admin defines a **standard product** in the catalog, for example:

> **Paddy BRRI-28, Bogura** — moisture at most 14%, foreign matter at most 1%, price quoted per kg, tick ৳ 0.10, deposited and collected at the Bogura warehouse.

Each product sets:
- the crop and variety, and the **quality limits** crop must meet (a different quality is a different product, never a grade field)
- the **unit** prices are quoted in. Crop trades in whole warehouse units of its receipt, each holding the kilograms the inspector set at its QC (2.2, 2.4)
- the **tick** (smallest price step)
- the **approved warehouses** where it can be deposited and collected
- a **daily price limit** (for example ±10% of the previous day's closing price), outside which orders are refused

Only storable crops and spices are traded: perishable produce cannot sit in a warehouse, so it has no receipt and no place here.

### 2.2 The seller brings crop in

1. The seller brings crop to an approved warehouse.
2. An **inspector** of that warehouse finds the seller by phone number, picks the product, weighs the crop and records a reading for each of the product's quality limits. Crop that passes gets a **QC** on the ledger: product, warehouse, weight and readings. The seller sees it with its number. Crop that fails gets no QC (or a QC for another product at that warehouse whose limits it meets). A QC is valid for 7 days and is used by one intake. The inspector may withdraw an unused QC with a reason.
3. The site's **operator** finds the seller, picks their open QC and places the crop in lots: partly filled lots of that product first, then empty ones. **One receipt is issued on the ledger** at once, for the QC's weight and owned by the seller. It records the product, warehouse, kilograms, intake date, storage term, and a fingerprint of the intake record (QC and lot placements included). One person holds one staff role, so the inspector and the operator are always two people.
4. The seller sees the receipt in their account. Anyone can check a receipt's status on the public receipt check page (carried over from WeGro), without seeing who owns it.

The receipt is now the crop. The warehouse cannot release that crop to anyone but the receipt's holder.

**Lots, units and the lot register.** Every warehouse is made of lots of 10 units, each unit a fixed piece of floor; the admin gives a warehouse's size as its number of lots. How many kg fit in a unit depends on the crop (paddy takes more room than wheat, dried chilli far more), so the **inspector sets the kg per unit at each QC**, a whole number from 10 to 200, and the weight taken in must fill whole units of it: no unit is ever part full (any extra goes back to the seller, outside the system). 1,000 kg of paddy may go in at 50 kg a unit (20 units), or 980 kg at 70. The receipt keeps that size, and so does every part split off it: selling, collecting and settling all move whole units of it (changed 2026-12-22, TODO item 54). A unit holds one owner's crop of one product, so one lot may hold several owners' crop and several products, unit by unit. Crop fills free units of partly used lots first, then empty lots; an intake that does not fit is refused, and the QC form shows the units needed against the units free as a guide. 5,300 kg of maize at 100 kg a unit takes 53 units: five whole lots and 3 units of a sixth, whose other 7 units may hold, say, another depositor's 350 kg of paddy at 50. Operators and inspectors keep a register of their warehouse's lots, showing which receipt each unit belongs to (staff see names). When part of a receipt is sold, nothing moves in the warehouse: the register moves those units to the buyer's new receipt. The register is kept by the backend; the ledger holds ownership, by receipt.

### 2.3 The seller chooses what the crop is for

A new receipt is **Not Chosen**: it cannot be sold or collected until its seller picks one of three purposes, on the ledger:
- **For Sale**: it can be sold on the exchange (2.4) or collected (2.7). Crop bought on the exchange starts For Sale.
- **New Loan**: the seller borrows against it from WeGro or a partner bank (2.9).
- **Loan Settlement**: the seller owes WeGro a loan (one running on the exchange, or one made outside it), and WeGro's Output team agrees with the seller a price for this crop to settle it (2.10).

When crop is put up For Sale, the receipt shows its **Expected Payable**: kilograms × the product's 7-day average price of paid trades, weighted by kilograms. If there were none, it uses the last close, then the reference price. It is shown with the commission off too. For Sale crop can move to a loan purpose when nothing of it is held for orders or collection. New Loan crop goes back to For Sale once no loan is open.

### 2.4 Orders go into the order book

- A **bid** is for any whole number of kg, at least 10. An **ask** is in whole units of its receipt.
- A **bid** says "buy N kg of this product at up to this price". No money is needed to place it: the buyer pays after a match (2.5).
- An **ask** says "sell N kg at no less than this price, and no less than M kg to any one buyer". The seller chooses that **minimum** M, also in whole units of the receipt (one unit by default). Only For Sale crop can be offered, and placing an ask **locks** those kilograms of the seller's receipt. When what is left of an ask is below its minimum, a buyer may still take all of what is left.
- Orders are **limit orders**, at prices on the tick and within the day's price limit. Each stays until it is filled, cancelled or reaches the end date its owner chose. Cancelling unlocks what is left.
- The **order book** for each product is visible to everyone: prices and quantities at each level, never names.

### 2.5 Orders match, and the buyer pays

When a new order meets one already in the book, the ledger matches them **by best price, then by who came first**. The trade happens at the price of the order that was waiting. One order can fill against several, and part of an order can fill while the rest waits. Each fill is the most whole units of the seller's receipt that fit in what the buyer still wants, never more: a bid for 500 kg meeting a receipt in 70 kg units gets 490 kg, and its last 10 kg waits for a seller whose units fit. Whole units under the seller's minimum are passed over. An order never matches another order of the same account. Both sides see the exchange as their counterparty, never each other.

A match is a **trade waiting for payment**. Its kilograms are held for the buyer on the seller's receipt, and the buyer has **5 days to pay**:
1. The buyer pays into one of WeGro's payment accounts and uploads proof: bank, district and branch (with its routing number), or cash, with photos. Part payments are allowed.
2. One Accounts person checks the proof against the bank statement and accepts it with the statement reference, or rejects it with a reason. The 5-day clock pauses on the ledger while a proof waits for review.
3. When accepted proofs cover the trade's total, the payment is confirmed on the ledger. The sold kilograms split off the seller's receipt into a new receipt owned by the buyer, For Sale. A bid filled from several sellers gives the buyer one receipt for each, never one mixed receipt.

Unpaid past the deadline, the trade **lapses**: it is cancelled and the kilograms go back to the seller's receipt, free to sell again. Money already accepted for a lapsed trade becomes a **refund due**, and Accounts records the refund's reference. Bank references go on the ledger only as fingerprints, and each is used once across all payments in and out. Only paid trades count on the price board, the chart and the next day's price limit.

### 2.6 The seller is paid

Each paid trade gets a **Realized Payable**, set from its price when its payment is confirmed. WeGro's **commission** is worked out from it automatically: 1% to start, at most 10%. Only the super admin changes the rate, and each trade keeps the rate in force when its payment was confirmed. Accounts may add **Other Costs** as line items. The **Final Payable** is the realized amount less commission and costs. Accounts pays it into the seller's verified bank account and records the reference; the ledger keeps the payout only as fingerprints of the amount and the reference. A seller without a verified bank account waits. The seller and the office see the payout; the buyer never does. Buyers pay only the price.

### 2.7 After the trade

The buyer now holds a receipt and can:
- **sell it again** by posting an ask, as often as they like while the storage term lasts
- **collect the crop**: request release of some or all of a receipt's kilograms, in whole units of the receipt. The kilograms are set aside at once and whoever collects (the holder or someone they name) gets a code by SMS. The site's operator enters the code at the gate with what was handed over (less than asked is allowed), which closes those kilograms on the ledger there and then. A disputed collection goes to an admin.

Before a receipt's storage term ends, the crop is re-checked and the term extended, or the holder must collect. A receipt past its term cannot be traded.

### 2.8 Lenders

WeGro is lender #1 on the ledger from the start; its office acts for it (Operations, CRM and Accounts for its loans). The super admin adds **partner banks** from the bank list, gives each a Bengali name, and can stop or restart a bank's new loans. The super admin also registers each bank's staff (the Lender role), each placed at one bank for good. A lender has its own ledger account, which can hold crop it takes in a settlement or on a default.

### 2.9 A new loan against a receipt

1. On a New Loan receipt, the seller applies to WeGro or a partner bank taking new loans: the amount asked, a term in months and a note. The receipt is held (pledged) on the ledger from then until the loan closes. One application or loan per receipt at a time.
2. The bank's staff see their own applicants' full ID details, crop, kilograms and warehouse, and decide. One person decides at a time. **Approving** records the amount, the yearly rate and the due date. The money is paid outside the exchange, and its reference is kept only as a fingerprint, used once. **Declining** needs a reason. The seller may **withdraw** while it waits. Declined or withdrawn, the receipt stays New Loan.
   **WeGro's go through its office, step by step** (added 2026-12-29, TODO item 56). **Operations** records the application and sends it to the CRM team, with an optional note. **CRM** (anyone on the team) sets the terms: the amount, no more than was asked, the yearly rate and the due date; or declines it, with a reason. All that was asked goes straight to Accounts; less waits for the **seller** to accept the terms or withdraw. **Accounts** then disburses it, paying outside the exchange and entering the payment's reference (a fingerprint, used once), and the loan runs from that day; or sends the terms back to CRM with a reason, and CRM sets them again (the seller accepts again if it is less than asked). The seller may withdraw at any step before the money. Each step is on the ledger and only that step's team may take it; the super admin holds all three. Operations and CRM see only WeGro's loans, with the applicant's ID details; each team has its queue on the dashboard. Throughout, the receipt stays the seller's but held: it cannot be sold, collected or used again until the loan closes.
3. The app shows the amount due (simple interest from the day lent) as a guide. The lender marks the loan **repaid**, and the receipt is For Sale again. From the day after the due date, the lender may **claim on default** and take the whole receipt.

### 2.10 A WeGro loan settled with crop

On a Loan Settlement receipt, **Output offers terms**: the loan (one of the seller's running WeGro loans on the exchange, or, by its reference, kept only as a fingerprint, one made outside it), the amount owed (for a loan on the exchange, filled in with what is owed today: the amount lent with simple interest, or what an earlier settlement left owed; Output may change it) and a price per kg, filled in with the market's last price and changeable. The seller sees the whole offer: what WeGro would take, its commission and what is over. They **accept**, **turn it down** (the receipt goes back to them, Not Chosen, and the loan keeps running) or **ask a higher price**; Output accepts that price or answers with new terms, back and forth, every offer and answer kept on the settlement's page. Once both agree, **Output confirms**, and only then is anything taken, on the ledger (changed 2026-12-29, TODO item 57).

A settlement is a kind of trade, so **WeGro's commission** comes off at the trades' rate (1%), on what WeGro takes, before the loan is paid. WeGro takes the whole units of the receipt whose worth, less the commission, covers what is owed, rounded up, as a receipt of its own; the rest stays the seller's, For Sale. Crop worth less than the loan and commission is all taken, and what is still owed is recorded. A loan on the exchange that the crop covers is repaid, and the receipt held for it is For Sale again; one it doesn't cover keeps running for the rest, its receipt still held (added 2026-12-17, TODO item 53). What rounding up to whole units leaves over goes to **Accounts**, who pay it to the seller from **Settlement Payouts**, a page of its own apart from trades' payouts: into the seller's verified bank account, less any Other Costs, with the payment reference kept as a fingerprint. A seller who owes WeGro nothing gets the receipt back from Output, Not Chosen, with the reason.

**A lender's own crop.** Crop a lender takes (WeGro's in a loan settlement, a bank's on a default) becomes a receipt the lender holds, For Sale, in its own section: **WeGro's Receipts** for the office, **Our Bank's Receipts** for a bank's staff, listing only what that lender holds. Admins and the super admin act for WeGro and auditors look; a bank's own Lender staff act for their bank. Acting means what a seller does with their receipt: sell it on the exchange (the order is the lender's, and buyers still see only the exchange) or collect it from the warehouse, always by someone named, whose code goes to them by SMS. WeGro selling its own crop takes no seller commission and pays nobody out: the money is already WeGro's once Accounts accepts the buyer's payment. A bank selling is paid like a seller, the 1% commission taken, into the bank's account, entered on the bank's page and verified by another admin (added 2026-12-23, TODO item 55).

### 2.11 Prices are public

A **price page, open without signing in**, shows for each product:
- last price, change from the previous close, day's high and low, volume traded
- best bid and best ask, and the top levels of the order book
- price history by day (open, high, low, close, volume)

Every price comes from paid trades on the ledger, so anyone can check it.

### 2.12 The market is watched

Simple rules, each explainable in one sentence, raise **surveillance alerts** to the auditor:
- a trade far from the recent market price
- two accounts that keep trading with each other (possibly the same person)
- a sudden price move within a short time
- one account holding most of a product's receipts or orders

An alert is a flag for a person to look at, not an automatic block.

### 2.13 Around all of it

Carried over from WeGro and kept working throughout:
- **Notifications** for each step: QC issued, receipt issued, order filled (fully or partly), order expired, payment accepted or rejected, trade paid or lapsed, seller paid, loan decided or closed, loan settled, collection ready, alert raised. Everyone connected is told and the person who did the action is not, except of their own order filling: both sides of a trade are told.
- **Dashboards** per role, **audit** history checked against the ledger, **system status**.
- **English and বাংলা** everywhere, with Bengali digits and ৳ amounts.
- **Light and dark**, by a sun and moon switch beside EN | বাংলা. It follows the device's own setting until the person picks, and the pick is kept on that device. The dark colours are WeGro's own greens, leaf and amber, brightened to stand out on a deep green-black page; every text and button stays as readable as in light. Printing is always light.

---

## 3. Rules that hold everywhere

- Everything that changes hands (QCs, receipts and their purposes, orders, trades and their payments, seller payouts, loans and settlements) is on the ledger.
- **No one person alone can create or release crop.** An inspector's QC and an operator's intake are two people; crop leaves only against the code sent to whoever collects. Every payment in or out is matched to the bank statement by Accounts.
- Money on the ledger is whole poisha. Bank, payment and loan references are stored only as fingerprints, and so are per-person payout amounts.
- Buyers and sellers never learn each other's identity, even after payment, enforced in the API, not just on screen. Staff see names; a bank's staff see their own applicants'.
- Each person has their own ledger key, held by the platform. Contracts identify people by participant id.
- Quality is a separate product, never a grade field.
- Errors and notifications travel as codes and are translated in the app.
- The frontend keeps WeGro's look: same shell, components, brand, theme and language switch. New screens (order book, price page, payments, loans) are built from those parts. Dark mode is the same look in WeGro's colours brightened, not a restyle.
- Every list has a search box with a Find button.

---

## 4. What changes from WeGro's code

| Area | What happens to it |
|---|---|
| Sign-in, people, roles, keys, consent, revoking access | Kept, with the exchange's twelve roles. |
| Audit, notifications, dashboard, jobs, system status | Kept, with the project parts cut out. |
| Catalog | Kept, extended with lot size, tick, quality limits, approved warehouses and price limits. Inputs, farm-update types and weather events go. |
| Warehouses and receipts | Kept, but crop is checked (a QC) before it is taken in, receipts are issued to whoever deposits (not a project's farmer), carry the seller's chosen purpose, can be traded again after a sale, can be pledged for a loan, and are released only against the collection code. Buy-back by WeGro goes. |
| Bank accounts, bank list, payment accounts, payment proofs | Kept: buyers pay into WeGro's payment accounts with proofs, as WeGro's marketplace payments work, and sellers are paid into their verified bank accounts. The bank list also gives the partner banks. |
| Listings, offers, admin-approved deals, buyer requests | **Replaced** by the order book; the old marketplace is gone. |
| Listings without a receipt (perishables, outside sellers' goods) | Go: everything traded is in a warehouse. |
| Fee slabs | **Replaced** by a commission on the seller's side (2.6). Buyers pay only the price. |
| Banks (as a role) | **Back as lenders**: partner banks lend against receipts (2.8, 2.9). |
| Projects, vouchers, farm updates, insurance, settlement, track records | Not in this platform at all. ConsentRegistry, which only shares farmers' track records with banks, goes with them (to confirm). |

---

## 5. Not in this platform, or not yet

**Never here** (it stays in WeGro): project funding and bookings, input vouchers, field officers' farm updates, crop insurance, profit split and payouts, track records, WeGro buying back crop.

**Not yet**, only if decided later:
- forward and futures contracts, margin, daily settlement of positions
- what a lender does with crop it takes (selling it on the exchange, for instance)
- loan money paid through the exchange (today it is paid outside and recorded)
- trading members or brokers acting for others
- storage fees charged through the ledger
- any other link with WeGro's platform, such as WeGro's harvests sold here

---

## 6. Decisions still open

Put to the user's senior on 2026-11-26. On 2026-11-28 the user adopted the "assumed for now" answers below for building; the licence question stays open.

| # | Question | Assumed for now | What changes if not |
|---|---|---|---|
| 1 | Spot only, or forwards and futures too? | Spot only. | Margin, positions and daily settlement get added later. |
| 2 | Who trades: anyone directly, or only registered trading members? | Directly, as the copied sign-up already works. | A member role trades for clients; clients' accounts sit under a member. |
| 3 | Which crops first, and who certifies warehouses and checks quality? | A few storable crops (paddy, wheat, maize, spices); the inspector role as above. | Who can hold the inspector role and issue QCs. |
| 4 | Licence from BSEC, or partner with an existing exchange? | Built as a prototype either way. | A partner may set its own rules for products, fees and settlement. |
| 5 | WeGro's platform: separate, or feeding harvests in? | Separate, apart from WeGro as payment collector and lender. | A link where WeGro's receipts arrive here as deposits. |
| 6 | One order book per product across all its warehouses, or the warehouse as part of the product? | The warehouse location is part of the product (like quality), so a buyer knows where they collect. | Buyers might receive crop at any approved warehouse. |

---

## 7. Order of work

All ten steps are done (the first nine by 2026-12-09, the corrections by 2026-12-17). One step at a time, each finished with tests at the coverage floors (100% lines, 90% branches), English and Bengali text, and sample data. [TODO.md](TODO.md) breaks these steps into numbered items to tick off.

1. **Cut the copy free of projects.** Remove every link to the left-out parts (find them with the TypeScript and Solidity compilers), take `projectId`, `saleIncome`, `buyBackIncome` and `openReceipts` out of the contracts, replace the old migrations with one fresh migration, and regenerate the contract bindings and API client. Done when it builds, runs and passes its tests with the marketplace working as in WeGro, minus projects.
2. **Settle section 6** and write the step-by-step TODO.md for the steps below.
3. **Standard products and receipts:** lot size, tick, quality limits, approved warehouses, price limits; receipts for any depositor, tradable again after a sale.
4. **Cash balances:** paying in and taking out, and the daily reconciliation. Replaced in step 10.
5. **The order book, matching and settlement at match**, on the ledger. Then the old listings, offers, deals and buyer requests are removed.
6. **Collection** with the holder's code, re-checks and storage terms.
7. **The public price page.**
8. **Surveillance alerts.**
9. **Sample data, load test and Bengali review** of the whole platform.
10. **The reviewers' corrections** (TODO items 43–53): quality checks before intake, the seller's choice, cash balances removed, trades waiting for payment, buyer payment proofs, commission and seller payouts, lenders, new loans, loan settlement, the wrap-up, and settlements paying loans on the exchange. Since then: each receipt's own unit size, lenders' own crop, WeGro's loans through Operations and CRM, and loan settlements agreed through Output.

---

## 8. Working in this folder

- `contracts/`: Hardhat 3, Solidity 0.8.34, evmVersion "paris". Tests: `npx hardhat test solidity`. After a contract change, run `npm run contracts:sync` in `backend`, then `npm run dev:reset` at the root.
- `backend/`: NestJS, TypeORM and Postgres, one folder per module. Tests: `npm test`, `npm run test:chain`, `npm run test:all:cov`. New migrations: `npm run migration:generate --name=X`, then `npm run migration:run`.
- `frontend/`: React 19, Vite, TanStack Router, Redux Toolkit and RTK Query (no Axios), oxlint and Prettier. Tests: vitest and Playwright. With the backend running, `npm run api:generate` refreshes the API client.
- Root: `npm run dev`, `npm run dev:stop` and `npm run dev:reset`. The chain saves to `~/.local/state/commodity-exchange-dev/`; stopping also clears Anvil's leftover temporary folders.
- The database is `commodity_exchange_db`, never WeGro's `commodity_db`. It uses the same ports as WeGro (8545, 3000, 5173), so run one at a time.
- Secrets stay in `backend/.env` and the root `.env.local`; never print them.
- The user commits; nothing is committed or pushed for them.

---

## 9. Changed after review, 2026-12-12

The user's reviewers looked at the first version and asked for the warehouse, payment and lending flow to match how WeGro and its partners really work. What was replaced, and why:

| Before | Now | Why |
|---|---|---|
| The operator recorded the intake and an inspector confirmed it. | The inspector checks the crop first and issues a QC; the operator takes it in against the QC and issues the receipt at once. | Quality is settled before the crop is accepted, as at a real warehouse gate. |
| A receipt could be sold as soon as it was issued. | The seller first chooses For Sale, New Loan or Loan Settlement. | Much stored crop is for borrowing against or for paying back a loan, not for selling. |
| Buyers paid money in ahead; trades settled from cash balances on the ledger; sellers withdrew; Accounts reconciled balances daily. | No balances: a match waits up to 5 days for the buyer's payment to WeGro, checked by Accounts, then the receipt moves. | WeGro already collects payments this way; holding traders' money in exchange balances was a burden nobody asked for. |
| A fixed fee by trade size on both sides. | A 1% commission (changeable) off the seller's Realized Payable, plus Other Costs; Accounts pays the Final Payable. | WeGro's business model: the seller pays a share, the buyer pays only the price. |
| No lending. | Lenders (WeGro and partner banks), loans against pledged receipts, and WeGro loans settled with crop. | Warehouse-receipt financing is the main reason farmers store crop with WeGro. |
