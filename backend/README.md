# Backend

The commodity exchange's API. It keeps the working data in PostgreSQL, writes every business fact to the smart contracts on the local chain, and copies the ledger's events back into the database so pages read fast and every record can be checked against the ledger.

- NestJS 11, TypeORM on PostgreSQL, ethers 6
- One custodial key per person, derived from one seed; the operator (key 0) is the super admin
- Money in poisha (whole numbers); payment references go to the ledger only as keyed hashes
- Prototype: made-up data, no real money

This file covers setting the backend up and running it.

## Requirements

- Node.js 22 or newer (developed on 24)
- PostgreSQL (developed on 18), installed directly
- The contracts workspace next to this folder (`../contracts`), with its dependencies installed

## First-time setup

1. **Database.** Create a user and a database:

   ```bash
   sudo -u postgres psql -c "CREATE USER commodity_user WITH PASSWORD 'choose_a_password';"
   sudo -u postgres psql -c "CREATE DATABASE commodity_exchange_db OWNER commodity_user;"
   ```

2. **Settings.** Copy the example and fill in the four secrets:

   ```bash
   cp .env.example .env
   openssl rand -hex 32      # IDENTITY_MASTER_KEY
   openssl rand -base64 48   # JWT_SECRET
   openssl rand -base64 48   # PAYMENT_REF_SECRET
   ```

   Set `DATABASE_URL` to the database above. For local work, set `KEY_MASTER_MNEMONIC` to the phrase the Hardhat node's accounts come from, `test test test test test test test test test test test junk`. That phrase is public and only ever holds test currency, so never use it anywhere else. Keep a copy of `IDENTITY_MASTER_KEY`: without it, stored personal details cannot be read.

   The example file holds no usable values, and `.env` itself is ignored by git.

3. **Dependencies:** `npm install`

4. **Local chain.** In a separate terminal, start the node and leave it running:

   ```bash
   cd ../contracts && npx hardhat node --network devChain
   ```

5. **Contracts, database and super admin in one step:**

   ```bash
   npm run data:reset -- --yes --name "Your Name" --phone 01711000000 --seed
   ```

   This deploys the contracts, builds the database schema, empties the upload folder, creates the super admin (you type the password twice), and loads the sample data, writing its people's one-time passwords to `sample-credentials-<time>.csv`. Leave out `--seed` for an empty platform. It works only against the local Hardhat chain and never in production.

   The same steps by hand:

   ```bash
   (cd ../contracts && npx hardhat ignition deploy ignition/modules/Platform.ts --network localhost)
   npm run migration:run
   npm run user:super-admin -- --name "Your Name" --phone 01711000000
   ```

6. **Start:** `npm run start:dev`

   | | |
   |---|---|
   | API | http://localhost:3000/api |
   | Interactive docs | http://localhost:3000/docs |
   | Health | http://localhost:3000/api/health |

   Responses are wrapped as `{ data }` (pages: `{ data, meta }`); errors as `{ statusCode, error, message, code?, details?, path, requestId, timestamp }`. `code` is a stable reason (e.g. `ACCOUNT_LOCKED`) and `details` its values (`{ minutes: 2 }`): the app words the error from them in the reader's language, and `message` stays the English wording. Notifications likewise carry `params` beside their English `title` and `body`.

   - Codes come from one list, [src/common/errors/error-code.ts](src/common/errors/error-code.ts), published in the API docs with `LedgerErrorCode` (a ledger refusal keeps the contract's error name) and `ValidationRule`. A test fails if anything is thrown without a code, if a code is written as text, or if a listed code is never used.
   - Input checks answer `INVALID_INPUT` with `details.fields`: `[{ field, rule, limit? }]`. Several problems at once (intake details, a re-check, the bank list) answer with `details.problems`, each `{ code, message, details }`.
   - A value with a Bengali form travels as `x` and `xBn` (a produce's `name` and `nameBn`).
   - Adding an error: add the code to the list, throw `{ message, code: ErrorCode.X, details }`, and add its English and Bengali wording in the frontend (`frontend/src/i18n`). Adding a notification: add its kind to `NotificationKind`, send `params`, and word it in the frontend. The frontend's type check fails until both languages have it.

### Demo mode

With `DEMO_MODE=true`, startup creates one verified account for every role. `POST /api/auth/demo/login` with `{ "role": "seller" }` signs in as that account without a password. Use it for demos only; the app refuses to start with it in production.

### Forgotten passwords

Someone who forgot their password asks for a 6-digit code by SMS (`POST /api/auth/password-reset/request`), checks it (`…/verify`) and sets a new password with it (`…/complete`), which clears a lockout, ends every other session and signs them in. The answer is the same whether or not the number is registered. A code lasts 10 minutes and allows 5 wrong tries; a new one can be asked for after 60 seconds, at most 5 an hour per number. Only a keyed hash of the code is stored.

The same codes confirm a new number when someone changes their own details (below); each code is for one purpose only.

With `SMS_PROVIDER=log` (local work) the text is written to the backend log instead of being sent: look for `SMS` there to read the code. A real SMS provider is added behind the `SmsSender` interface (`src/modules/auth/sms/sms-sender.ts`) with its credentials in `.env`; production refuses to start without one.

### The super admin

The super admin holds every office power: whatever an admin, Accounts or an auditor may do, including recording pay-ins, paying withdrawals and setting opening prices. Staff approvals never need the super admin's on top. The super admin does not act as people outside the office (buyers, sellers and warehouse operators), or as a quality inspector. Rules that a second person checks still apply: bank details the super admin entered are verified by someone else.

This is built in centrally, so new sections inherit it: the role guard lets the super admin through wherever an office role is listed (`actsAs` in `src/modules/users/roles.ts`), and on the ledger `AccessGuarded._hasRole` does the same for the super admin's key, which records itself as `SUPER_ADMIN_ID` where a participant id is kept.

### Registering people

Staff (admins, Accounts, auditors, quality inspectors) are registered by the super admin; sellers, buyers and warehouse operators by an admin. `POST /api/participants/check` runs the ID check and the duplicate checks of a registration without saving anything, so the registrar confirms before it goes on the ledger. Each check carries a `reason` (the `IdCheckReason` list in the API docs) and its `params`, worded in the app. A registration answers with the temporary password once and texts it to the person in the language chosen for them (`smsSent` says whether the SMS went out); a reset does the same. If the ledger is slow to confirm, the person is saved as `submitted` all the same and the password still handed over; the indexer or sync confirms them.

### Revoking access

Someone verified who leaves (a member of staff who resigned or was dismissed, a business whose contract ended) has their access revoked, not deleted: their records and what they did stay, attributed to them. `GET /api/participants/:id/open-work` lists what they still have open (bank details they entered that wait for verification, receipts they hold, open orders, the warehouse site they run, the sites they inspect), to see before revoking; it does not stop the revocation. `POST /api/participants/:id/revoke` takes a `reason` (`RevocationReason`: resigned, dismissed, contract_ended, left_platform, terms_breach, other) and a `note` (required for other); the super admin revokes staff, an admin everyone else. Their role is revoked on the ledger, every session ends at once, and signing in answers `ACCESS_REVOKED`. Verifying them again restores access. `POST /api/participants/:id/reject` is only for registrations not yet verified.

### Finding people

Lists of people take `q`: a mobile number (phone index), an NID (NID index) or words of a name. Names stay encrypted; each word of a name is kept as a keyed hash (`person_name_tokens`), so typing any whole word finds them, every word typed must be in the name, and nothing is decrypted to search. A part of a word does not match. The words are rewritten whenever a name is saved or changed, and people saved before the index existed are indexed at startup. The same rule (`PersonSearch`) serves every list that shows people.

### Signing up

Buyers and sellers sign up themselves: `POST /api/auth/sign-up/code` texts a code to a number not yet registered, and `POST /api/auth/sign-up` takes the same details as any registration, the roles they choose (`roles`: buyer, seller or both), the code and their own password. Someone choosing several holds them all on one key, on the ledger as in `users.role` plus `users.extra_roles`, and their permissions merge; revoking, restoring and replacing a key cover every role. Being on both sides of the exchange changes nothing about who knows whom: nobody learns the other side of a trade, a new order that would meet their own waiting order on the other side is refused (`ORDER_CROSSES_OWN`), and `GET /api/orders?side=bid|ask` separates the two. They go through the ID check, are registered and verified on the ledger at once by the platform's key (`selfRegisterParticipant`, which the contract allows only for those two roles), and are signed in. If the ledger has not confirmed them yet, sign-up answers `REGISTRATION_CONFIRMING` like a sign-in would; the `sign-up-retry` job (every `SIGN_UP_RETRY_MS`) sends such registrations again by the platform key, so they can sign in within minutes without anyone stepping in. Every other role is registered for them.

### Email addresses

An email address is optional and signs in like the number (`POST /api/auth/login` with `email` instead of `phone`) once it is confirmed: `POST /api/auth/me/email/code` emails a code, `POST /api/auth/me/email` saves the address with it, `DELETE /api/auth/me/email` removes it. It is stored encrypted with a lookup index (one account per address) and is not part of the ledger fingerprint, so it needs no admin. With `EMAIL_PROVIDER=log` the email is written to the backend log (look for `Email`); production refuses to start without a real provider behind `EmailSender` (`src/modules/auth/email/email-sender.ts`). Codes by SMS and by email share one table, `verification_codes`, each for one purpose.

### Changing one's own details

Everyone sees their own details in full (`GET /api/me/details`) and can ask to change any of them (`POST /api/me/details/change`); the details go through the same ID check as at registration. A new number must first be confirmed by a code sent to it (`POST /api/me/details/phone-code`, then the code with the change). The request waits for an admin, or the super admin for staff (`GET /api/detail-changes`, `…/:id`, `…/:id/approve`, `…/:id/reject` with a reason); approving writes the new fingerprint to the ledger, signed by the approver, and the new number signs in from then on. A new request replaces one still waiting, and the person can take one back (`DELETE /api/me/details/change`). Nobody decides their own. The requested details are stored encrypted until decided. The super admin, who keeps only a name and a number, changes them at once.

### WeGro's payment accounts

Traders pay WeGro, never each other. WeGro's accounts to pay into are kept by the super admin and Accounts (`/api/payment-accounts`: the branch picked from the bank list, one account per branch and number, retired rather than deleted) and shown to buyers while in use (`GET /api/payment-accounts`). Each is marked as holding traders' balances or not (`holdsBalances`): pay-ins go only into marked accounts, and only marked accounts are counted in the reconciliation. `GET /api/payment-accounts?for=balances` gives the accounts to pay into, `for=other` the exchange's own.

### Cash accounts

Every buyer and seller has a balance with the exchange, kept on the ledger (`CashLedger`) in poisha: `available` to spend or take out, and `locked` (asked to be taken out, or held for waiting bids). `GET /api/me/balance` gives both, plus pay-ins still being checked (`awaiting`). `GET /api/me/statement` lists every move of the trader's money newest first, each with the balance after it, built from the ledger's own events (so it trails the indexer by a moment), found by amount (`q`). Each money move takes one Accounts step, and every bank or payment reference is kept on the ledger only as a fingerprint, each used once (`PAYMENT_REF_ALREADY_USED`).

- **Paying in.** The trader pays into a balance account and sends proof (`POST /api/pay-ins`, multipart: `paymentAccountId`, `amount`, `transferredOn`, `method`, the branch paid from or the reference, an optional note, and 1 to 3 photos or PDFs as `files`). One Accounts person finds it on the bank statement and records it with the amount actually credited and the bank reference (`POST …/:id/record`, which goes to the ledger and credits the balance at once), or rejects it with a reason (`…/reject`). There is no second step.
- **Taking money out.** A trader with verified bank details asks to take out up to what is available (`POST /api/withdrawals`, `amount`), which locks it; the bank account is kept with the request as it was then. They may take it back until it is paid (`…/:id/cancel`). Accounts refuses it with a reason (`…/refuse`, unlocked) or pays it and records the payment reference (`…/pay`), and the money leaves the balance at once. There is no second step.
- **Lists.** `GET /api/pay-ins` and `GET /api/withdrawals` give a trader their own and the office everyone's, filtered by `status` and found by the trader's name words, phone or an amount (`q`; a number starting with 0 is a phone, never an amount). Each record's proof files are at `GET /api/pay-ins/files/:fileId`.
- **Reconciliation.** Accounts counts what each balance account holds by the bank statement (`POST /api/reconciliations`: a closing balance for exactly the active balance accounts, else `RECONCILIATION_ACCOUNTS_MISMATCH`, and a note). The count is set against what the bank should hold: everyone's balances on the ledger (a recorded pay-in is already in them, and a paid withdrawal already out; the pending pay-ins and unconfirmed payouts kept with each count are zero since the single step). Any difference marks it `mismatch` and tells the super admin and admins. Counts are kept off the ledger with their workings (`GET /api/reconciliations`, found by day `YYYY-MM-DD` or note words, filtered by `status`; `…/:id`), for the office and auditors.

### Warehouse

Sites are the warehouses and cold stores WeGro works with. An admin adds one (`POST /api/warehouse-sites`), changes its details (`PATCH /api/warehouse-sites/:id`; the new fingerprint goes to the ledger, `updateSite`) and closes or reopens it (`…/:id/close`, `…/:id/reopen`; `setSiteClosed`). A closed site takes no new goods or operators; the receipts it holds stay valid and its operators still re-check and release them. Operators are put at a site with `PUT /api/warehouse-operators/:operatorId` (`siteId: null` removes them). Quality inspectors are assigned by an admin with `PUT /api/warehouse-sites/:id/inspectors/:inspectorId` and taken off with `DELETE` on the same path (both change nothing if already so; `INSPECTOR_INVALID` for anyone but a verified inspector). An inspector may cover several sites and a site have several inspectors; each site lists its `inspectors`. An inspector sees only the sites they cover and the receipts there; they confirm or reject the intakes and re-checks operators record. A site's size is its number of 1-tonne lots (`lotCount`, each of 10 units of 100 kg; `capacityKg` is worked out from it), never fewer than the highest lot holding crop (`LOTS_IN_USE`). Sites are searched by words of the name, the address or the district (`q`) and filtered by `state` (open, closed).

An operator records crop coming in for the seller who brought them (`POST /api/warehouse-receipts`: `sellerId`, a verified seller, else `SELLER_NOT_FOUND`; `productCode`, a standard product kept at their site, else `PRODUCT_NOT_AT_SITE`; `quantity` in multiples of 100 kg; and `readings`, one for each of the product's quality limits, each within it, else `READING_OVER_LIMIT`, `READING_MISSING` and the like). The crop is placed in free units of the site's lots, partly used lots first (`WAREHOUSE_FULL` when it does not fit), and the intake waits on the ledger (`pending`) until an inspector of the site confirms it (`POST …/:id/confirm`: the receipt is issued) or rejects it with a reason (`…/:id/reject`: its units are freed). `GET /api/warehouse-sites/:id/lots` is the site's lot register: each lot's filled units, with the receipt, product and holder of each, searched (`q`) and filtered by `productCode`; each receipt shows where its crop is now (`heldIn`). The operator finds the seller by the phone number they give at the counter (`GET /api/warehouse-receipts/depositor?phone=`): only an exact match on a verified seller, and only their id and name come back. Receipts are searched by the owner's name words or the printed number (`WR-` and the id's first eight characters; `q`), and `expiresBy` lists those still held that expire on or before a day (the app uses today + 14 for Expiring Soon). An operator of the site re-checks a receipt with a reading for each limit and a later last day (`…/:id/extend`; one waiting at a time, `RECHECK_PENDING`), and an inspector of the site confirms it, extending the term, or rejects it (`…/:id/recheck/confirm`, `…/:id/recheck/reject`); `recheckPending=true` lists those waiting. An ask holds kilograms on its receipt (`locked`), and so does a collection under way (`releasing`, below); neither can be sold or collected twice. When part of a receipt is sold, those kilograms move to a new receipt for the buyer (`partOfLargerReceipt`), and a receipt sold whole is `sold_out`. Anyone can check a receipt by its QR without signing in (`GET /api/verify/receipts/:id`, `…/qr.svg`).

### Collecting crop

Taking crop out of the warehouse takes two people, like taking it in. The holder of an issued receipt (past its term or not) asks for whole 100 kg units of what is not held for sell orders (`POST /api/releases`: `receiptId`, `quantity`, and `collector`, a name and mobile number, when someone else will collect; `RELEASE_QUANTITY_INVALID` otherwise). The ledger sets those kilograms aside at once (`requestRelease`), one open request per receipt (`RELEASE_OPEN`; the receipt's `openReleaseId` points to it). A 6-digit gate code goes by SMS to whoever collects, and the holder sees it in the app too; it is kept encrypted. At the gate an operator of the site enters the code with what was handed over and what it went out on (`POST …/:id/hand-over`: `quantity`, whole units, at most what was asked; `code`; `notes`): the hand-over goes to the ledger with the operator's key (`recordHandover`) and the holder's confirmation with the holder's key (`confirmRelease`), so the kilograms leave the receipt there and then, and what was asked but not handed over is free again. A receipt left with nothing is `collected`, and its units are freed. Five wrong codes lock it (`RELEASE_CODE_WRONG`, then `RELEASE_CODE_LOCKED`); the holder sends a new one (`POST …/:id/code`, at most once a minute, `RELEASE_CODE_TOO_SOON`). The holder takes a request back until the hand-over (`POST …/:id/cancel`). The holder or the site's operator disputes an open one with a reason (`POST …/:id/dispute`), and an admin settles it with the kilograms that left, 0 for none, and a reason (`POST …/:id/resolve`). Reasons and the collector are kept on the ledger only as fingerprints.

`GET /api/releases` lists a trader's own, an operator's site's, and everyone's for the office (admins and auditors), filtered by `status` (`open` is requested, handed over and disputed; open ones oldest first, the rest newest first) and found by the printed receipt number, the product's code or name words, or, for the site and the office, the holder (`q`). `GET /api/releases/:id` gives one; anyone else gets `RELEASE_NOT_FOUND`. A collection's history and checks use record type `release`. The operator sees the holder and the collector, as at intake; a trader never sees who held the crop before them.

### Standard products

A standard product is what the exchange trades: one crop, of one quality, at one warehouse site (`MAIZE-BOG`: maize at Bogura with at most 14% moisture). Two qualities of one crop are two products; there is no grade. Its code, crop (storable and counted in kg, else `NOT_STORABLE` or `CROP_NOT_IN_KG`), variety, quality limits and site never change once defined. Its lot is always 1,000 kg, one warehouse lot (`LOT_SIZE_FIXED`). Its names and terms may change: price unit (a catalog unit of the crop's kind, and how many crop units it stands for; the lot must be a whole number of them), tick (taka), daily price limit (percent of the last close) and sort order.

- Everyone signed in reads them: `GET /api/products` (`q` finds words of the name, variety, crop, code or site; filters `produceCode`, `siteId`, `status`), `GET /api/products/:code` and `GET /api/products/:code/versions`, every version of the terms the ledger holds.
- An admin defines one (`POST /api/products`; the site must be registered and open), changes it (`PATCH /api/products/:code`) and pauses or resumes trading (`…/:code/pause`, `…/:code/resume`). Each change of terms, pausing and resuming included, is a new version on the ledger (`ProductRegistry.setTerms`); a change of sort order alone stays off the ledger. If the ledger refuses, the database is put back as it was.
- Quality limits are "at most" values for the fixed `QualityMeasure` list (moisture, foreign matter, broken, damaged and immature grains and other varieties in %, aflatoxin in ppb).
- Product history and checks use record type `product` with the code as its id.

### The exchange

Standard products trade on one order book each (`OrderBook` on the ledger), linked to the cash ledger and the warehouse receipts so a trade settles money and goods in one transaction. Buyers and sellers are traders here; the office sees everything.

- **The market.** `GET /api/markets` lists the products with the last price, the reference price and the best bid and ask (`q` finds a code or words of the name or variety), and `GET /api/products/:code/book` gives the best prices on each side with the kilograms and number of orders waiting at each, never who, plus today's price limit (`low`, `high`). Both are open without signing in. Each day's limit is measured from the last trade price before today (Dhaka time); until a product first trades, an admin sets its opening price (`PUT /api/products/:code/opening-price`; `OPENING_PRICE_LOCKED` once it has traded), and it takes no orders without one (`ORDER_NO_OPENING_PRICE`).
- **Price units.** Every answer with a price (markets, books, history, orders, trades) says what it is per: `priceUnit` (the catalog code), `priceUnitSymbol` and `priceUnitSymbolBn` (so pages that cannot read the catalog, such as the public ones, can word it), and `priceUnitSize`.
- **Prices.** Each product in the markets list and its book carries `day`: the change from the previous close (`referencePrice`, the last price before today, which also sets today's limit) to the last price, in taka and percent, and today's high, low, kilograms and number of trades. `GET /api/products/:code/history` gives its trading by day, oldest first: each day's first and last trade price, its highest and lowest, its kilograms and trades, over `range` 1m, 3m (the default), 1y or all (30, 90 or 365 days to today, or every day); days without a trade are left out. Days are Dhaka days, and every figure comes from the trades copied from the ledger. All three routes are open without signing in.
- **Orders.** A buyer bids (`POST /api/orders/bids`: `productCode`, `quantity` in whole 100 kg units, `price` per price unit on the product's tick, `endsOn`), which holds the total and the buyer's fee from their available balance (`ORDER_BALANCE_SHORT`; `GET /api/orders/bid-cost` works it out first). Anyone holding an issued receipt asks (`POST /api/orders/asks`: `receiptId` instead of the product, and `minQuantity`, the least one trade may take), which holds the kilograms on the receipt (`ORDER_RECEIPT_SHORT`). Prices outside the day's limit, off the tick, or on a paused product are refused, and an order ends at the end of its `endsOn` day, at most 30 days ahead and never after its receipt's term (`ORDER_END_INVALID`).
- **Matching.** An order trades at once with whatever it meets on the other side, best price first and oldest first at a price, at the waiting order's price; what is left waits. The ledger makes at most 20 trades per transaction; the rest is carried on at once and by the `order-matching` job. A trader cancels their own waiting order (`POST /api/orders/:id/cancel`), which releases what is left; the `order-expiry` job closes those past their end. An order whose owner can no longer pay the fee or is no longer verified is stopped (`stopReason`).
- **Settlement.** Each trade moves the price from the buyer's held money to the seller's available balance less the seller's fee, and the kilograms to a new receipt for the buyer. Both fees go to the exchange (`feesEarned` on the ledger, counted in the reconciliation). Traders take their money out as withdrawals (above).
- **Fees.** Each side of a trade pays a fixed fee chosen by the trade total from slabs kept on the ledger: up to ৳5,000 → ৳20, to ৳25,000 → ৳75, to ৳1,00,000 → ৳250, to ৳5,00,000 → ৳750, above → ৳1,500 to start. `GET /api/trading-fees` shows them to traders and the office; the super admin changes them (`PUT /api/trading-fees`: rising limits, the last without one, at most 20, else `FEE_SLABS_INVALID`), for trades from then on.
- **Lists.** `GET /api/orders` and `GET /api/trades` give a trader their own, newest first, and the office everyone's; orders are filtered by `status` and `side`, and both are found by a product's code or name words (`q`; trades also by an amount, and for the office by a trader). `GET /api/orders/:id`, `…/:id/trades` and `GET /api/trades/:id` give one.

Buyers and sellers never learn who the other is, before or after a trade. A trader sees only their own side of a trade (`mySide`, `net`); only the office gets both sides with the people (`buy`, `sell`). The book shows quantities, never owners, and searching by a person works only for the office.

### Market surveillance

Four rules look for trading that may need a closer look; they only raise alerts, never block or undo anything, and nothing about them is on the ledger.

- **The rules.** A trade far from the recent price (from the average of the hours before it, else the last price before it, else the opening price); two accounts that keep trading with each other (trades between them in the days up to a trade); a sudden price move (the biggest rise or fall from any price in the minutes before a trade); one account holding most of a product's issued receipts, open buy orders or open sell orders (once the product has at least the set kilograms).
- **When they run.** The `surveillance-trades` job checks each trade once, in the order they were copied from the ledger, keeping its place in `surveillance_cursor`; the `surveillance-holdings` job looks at holdings. An open alert on the same product, pair or holding gathers later trades (`hits`) rather than a new alert being raised; after it is closed, a pair is counted afresh from the trade after its last one. A holding alert whose share falls back is marked ended (`endedAt`) but stays open until reviewed, and a closed one is not raised again until that holding has ended. Trades are kept against their alert by number, with no link to the trades table, so a reindex of the ledger copy leaves alerts as they were.
- **Thresholds.** One set for the whole market, each rule on or off: `GET /api/surveillance/settings` (admins and auditors), `PUT` (admins; percentages in taka-style text such as `"5.00"`, the rest whole numbers). Each change is kept with who made it and the values before and after (`GET /api/surveillance/settings/changes`, found by who). They start at 5% from the 24-hour average, 5 trades in 7 days, a 5% move in 60 minutes, and 50% of a product with at least 5,000 kg.
- **Alerts.** Auditors (and the super admin) are told of each new one and see it in the dashboard's Open Surveillance Alerts queue. `GET /api/surveillance/alerts` lists them, latest first, by `status` and `rule`, found by a product's code or name, a trade number (`#123`) or a person (an account it names, or either side of a trade it counts); `GET /api/surveillance/alerts/:id` adds its latest 100 trades with both sides' names; `POST /api/surveillance/alerts/:id/close` takes an `outcome` (`no-issue` or `referred`) and a `note` (`ALERT_CLOSED` if it already is). Admins do not see alerts.

### Notifications

Every ledger event this backend sends notifies everyone connected with it: whoever must act next ("action"), and the people the record belongs to ("outcome"). For example, a seller when a receipt is issued to them, a trader when their order part fills, fills, expires or is stopped, a buyer when a receipt comes to them from a trade, a site's operators when crop waits to be handed over, the holder when it is collected (even though their own key confirmed it at the gate), admins and the other side when a collection is disputed, the holder and the site when an admin settles it, the other Accounts people when a recorded pay-in waits for approval, and an inspector given a site or taken off one. The person who did it is left out (they know); they are found by the transaction's sending key. Order fills are the exception: a trader whose new order met a waiting one is told it part filled or filled like the waiting order's owner, since the market filled it, not they. The super admin is told only of what they alone act on (staff registrations and staff detail changes) plus system alerts, which go to the super admin and admins. Reminders before warehouse storage ends come from a job. Each person reads their own: `GET /api/notifications` (newest first, `before=` for older, `unread=true`), `GET …/unread-count` for the bell, `POST …/:id/read` and `…/read-all`.

### Dashboard

`GET /api/dashboard` (super admin, admins, Accounts, auditors) gives, in one call: the queues the caller's role acts on (super admin and auditors see every queue: registrations, bank details, open sites without a quality inspector, disputed collections, pay-ins to record, withdrawals to pay, open surveillance alerts, which only they see) with counts and the 5 waiting longest; all-time figures (the value traded, trading fees earned, withdrawals paid out, receipts in store, people by role); and 12-month trends (traded, paid out, receipts issued). Each waiting item carries `params`, its values by queue (money in taka), so the app words it in the reader's language; `title` and `detail` are the same in English. Figures and trends are worked out at most once a minute.

`GET /api/dashboard/mine` is everyone else's own (buyers, sellers, warehouse operators, quality inspectors). It gives the queues waiting for them, in the same shape: for a buyer or seller, their collections waiting at the gate and their receipts whose term ends within 14 days; for an operator, collections to hand over at their site, receipts there to re-check before their term ends, and intakes and re-checks waiting for an inspector; for an inspector, intakes and re-checks to confirm at the sites they cover. `deadlines` names the queues whose items' `since` is the day they end. A buyer or seller also gets `trading`: their balance, open orders (count and the 5 latest), trades (count and the 5 latest, their side only, never the other side's name) and receipts held (count, kilograms, the 5 ending first), from the same services as their own pages. An operator or inspector gets `sites`: each of their sites with its receipts and kilograms in store. The office gets 403 here, and everyone else 403 on `/api/dashboard`.

### Bank details and the bank list

Payees are paid into a bank account (no mobile wallets): sellers, and any buyer or seller taking money out of their balance. They pick the bank, then the district, then the branch from the official list (`GET /api/bank-list/banks`, `…/banks/:bankCode/districts`, `…/banks/:bankCode/districts/:districtCode/branches`); the branch's routing number comes from the list (`GET /api/bank-list/branches/:routingNumber`), and they add the account number and the name on it. Only the routing number is sent (`PUT /api/me/bank-account`, or an admin's `PUT /api/participants/:id/bank-account`); the bank, branch and district names are taken from the list and kept, encrypted, with the details, so a later list does not change them. New details count once someone other than who entered them verifies them (`GET /api/bank-accounts/pending?q=`, `…/participants/:id/bank-account/verify` or `…/reject`).

The list comes from `src/database/bank seeds/` (`bank_branches.json`: banks, each with its branches; `districts.json`: the districts) and is loaded into an empty database at startup. An admin replaces the whole list by uploading new files of the same shape (`POST /api/bank-list/import`, fields `branches` and optionally `districts`); every entry is checked first and nothing changes if any is wrong. Routing numbers are 9 digits starting with the bank's code; those the files give as 8 digits (banks below 100, leading zero lost) get the zero back. `GET /api/bank-list` says how big the list is and who loaded it when; each import is recorded in `bank_list_imports` with the files' SHA-256.

## Everyday commands

| Command | What it does |
|---|---|
| `npm run start:dev` | API with reload on change |
| `npm run build` / `npm run start:prod` | Compile, then run the compiled API |
| `npm run lint` | oxlint with type information |
| `npm run format` | Prettier over `src/` and `test/` |
| `npm run migration:run` | Apply new migrations |
| `npm run migration:generate --name=Thing` | Write a migration from entity changes (read it before running: TypeORM drops and re-adds columns it could alter) |
| `npm run migration:revert` | Undo the last migration |
| `npm run contracts:sync` | After a contract change: rebuild the contracts and copy their TypeScript bindings into `src/blockchain/generated` |
| `npm run user:super-admin -- --name … --phone …` | Create the super admin (once) |

## Settings

Every setting is in [`.env.example`](.env.example) with its default and what it does; the app checks them at startup and names any that are missing or malformed. The ones you may want to change:

| Setting | When to change it |
|---|---|
| `DEMO_MODE` | `true` for demos with ready-made accounts |
| `SMS_PROVIDER` | `log` locally (codes in the log); a real provider in production |
| `EMAIL_PROVIDER` | `log` locally (email codes in the log); a real provider in production |
| `CORS_ORIGINS`, `PUBLIC_APP_URL` | The frontend runs somewhere other than `http://localhost:5173` |
| `INDEXER_BATCH_BLOCKS` | A node limits how many blocks or logs one request may cover |
| `INDEXER_CONFIRMATIONS` | A chain without instant finality: stay this many blocks behind |
| `KEY_FUNDING_WEI` | `0` on a network with free gas |
| `EXPIRY_SWEEP_MS`, `REMINDER_SWEEP_MS`, `WATCHDOG_*`, `SURVEILLANCE_*_MS` | How often the background jobs run |
| `THROTTLE_LIMIT`, `AUTH_THROTTLE_LIMIT`, `PUBLIC_THROTTLE_LIMIT` | Requests a minute per address, overall (100), for sign-in, codes and password changes (10), and for the public price routes (60). See [Rate limits and compression](#rate-limits-and-compression) |
| `PUBLIC_CACHE_SECONDS` | How long the public price routes reuse an answer for visitors who are not signed in (10; 0 turns it off) |

## Data tools

All three build the code first and run as command-line scripts.

### Importing people and the catalog

```bash
npm run data:import -- <folder>           # check only: nothing is written
npm run data:import -- <folder> --apply   # check, then import
```

The folder holds any of the CSV files below (UTF-8, a header row, as Excel saves them). The dry run reports every problem with its file and line. `--apply` brings the rows in through the same services the API uses, so the ledger receives everything. A second `--apply` skips rows already imported, so an interrupted import can be re-run. The import writes `import-report-<time>.csv` next to the files; with `--apply` it also writes `credentials-<time>.csv`, holding each new person's temporary password. Only you can read that file: hand the passwords out, then delete it.

Bold columns are required. Each row's `id` is its own, kept so a re-run skips what was imported.

| File | Columns |
|---|---|
| `units.csv` | **code**, **name**, **name_bn**, sort_order, **kind**, **symbol**, **symbol_bn** |
| `produce-types.csv` | **code**, **name**, **name_bn**, sort_order, **category**, **unit_code**, typical_duration_months, description, description_bn |
| `people.csv` | **id**, **role**, **full_name**, **phone**, **nid**, **date_of_birth**, **district**, **address**, acknowledge_flags |

Notes:

- Dates are `YYYY-MM-DD`; districts are codes such as `BOGURA`.
- People are run through the same ID check as registration. Any warnings it raises must be accepted with `acknowledge_flags` set to `true`.
- `--admin-phone` chooses which verified admin verifies the people (default: the first one). Staff are registered by the super admin, who must exist first.
- Catalog entries already there are skipped; one whose name another entry has is reported as failed.

### Sample data

```bash
npm run data:seed                  # the showcase: 20 people, 5 receipts
npm run data:seed -- --size large  # five times as much
```

This loads made-up people (staff, sellers, buyers, warehouse operators and a quality inspector), opens two warehouses (the inspector covering both), defines four standard products at them (one paused), takes each deposit in through both steps (operator and inspector), with two depositors' crop sharing a lot, gives each an opening price, and takes each depositing seller's crop through one story: stored, re-checked, traded whole, part sold (the rest of the ask waiting), and an ask and a bid that do not meet. The stored story's receipt runs for ten days only, so its re-check is due; then the same seller brings half a tonne more that waits for the inspector, and the open-orders receipt's re-check waits too, so the operators' and the inspector's dashboards have work on them. Three of those receipts also have a collection: a tonne waiting at the gate for someone the holder named, 400 kg handed over and collected, and 500 kg disputed by the site. Buyers are funded by approved pay-ins before they bid. Each story's prices are the market's last price (an ask a taka above it and a bid a taka below for the orders that wait). On the cash side it adds two payment accounts (one holding balances), three more pay-ins (two recorded and credited, one just sent), two withdrawals (one paid out, one waiting) and a morning reconciliation that matches. On a chain whose clock is in the past (the new chain `npm run dev` starts, 91 days back), it first enters the market's past: up to 90 days of trading in maize, paddy and wheat. Four farmers bring crop in the day before (two more harvests come later), four traders pay in, and each day's trades are made at their planned times by moving the ledger's clock forward: prices wander from the opening price a little each day, always on the tick and inside the day's limit, with no trading on Fridays and one sudden maize jump eight days before today that the surveillance rules flag. Traders resell what they bought, now and then one collects crop at the gate, and farmers take money out. The plan is in [src/data/seed/history-plan.ts](src/data/seed/history-plan.ts). Then the clock is brought to today and the stories above run. On a chain at today (a reset onto a running chain, or Hardhat), there is no past. Everything goes through the real services. It runs only on the local chain, and it refuses to run a second time; reset first.

Each sample person gets a one-time password, written to `sample-credentials-<time>.csv` in this folder (readable only by you, ignored by git). Sign in with a phone and password from it; the platform then asks for a new password. Delete the file when you no longer need it.

### Starting over

```bash
npm run data:reset -- --yes --name "Your Name" --phone 01711000000 [--seed [large]] [--import <folder>]
```

This redeploys the contracts, rebuilds the database schema, empties `UPLOAD_DIR`, creates the super admin, then imports and/or seeds, writing the sign-in details files described above. It works only on the local chain (31337) and never when `NODE_ENV=production`. `--skip-deploy` keeps the deployed contracts; key numbering then carries on from where the old data stopped, because a key the ledger has seen cannot be reused. Name and phone may also come from `SUPER_ADMIN_NAME` and `SUPER_ADMIN_PHONE`, and the password from `SUPER_ADMIN_PASSWORD`.

## Running it

### The ledger copy (indexer)

The indexer copies every platform event from the chain into the database, one block range per pass, each pass in a single database transaction, and rebuilds the read models from them. It starts from the deployment block by itself. If a pass fails, the next one tries half the range, so a range the node will not serve cannot stall it. If the chain was rewritten below the last block it read (a restarted local node, for example), it rebuilds everything from the deployment block.

`GET /api/health` shows the chain head, the last indexed block and the lag between them. Staff (the super admin, admins and auditors) get more at `GET /api/system/status`: an overall `ok`, `degraded` or `down`, the ledger's own time, how far the copy is behind as the watchdog counts it against `WATCHDOG_LAG_BLOCKS`, the indexer's failures and last error, and the watchdog's open incident.

### Background jobs

One scheduler runs every job, never two runs of the same job at once:

| Job | Default interval | Does |
|---|---|---|
| Order expiries | `EXPIRY_SWEEP_MS` (1 minute) | Closes orders past their end on the ledger, releasing what they held, clearing any backlog in one run |
| Order matching | `EXPIRY_SWEEP_MS` (1 minute) | Carries on matching orders that paused at the ledger's 20 trades per transaction |
| Reminders | `REMINDER_SWEEP_MS` (5 minutes) | Warehouse storage about to end |
| Surveillance trades | `SURVEILLANCE_TRADES_MS` (1 minute) | Checks the trades copied since its last run against the trade rules, raising or adding to alerts |
| Surveillance holdings | `SURVEILLANCE_HOLDINGS_MS` (15 minutes) | Checks who holds most of each product's receipts and open orders, raising alerts and marking those that ended |
| Indexer watchdog | `WATCHDOG_INTERVAL_MS` (5 minutes) | Tells admins when the copy falls more than `WATCHDOG_LAG_BLOCKS` behind, the node is unreachable, or passes keep failing |

The super admin, admins and auditors see each job's state and recent runs at `GET /api/jobs` and `GET /api/jobs/:name/runs`; the super admin can run one at once with `POST /api/jobs/:name/run`.

### Checking records against the ledger

- `GET /api/audit/verify/:type/:id` recomputes one record's fingerprint from the database and compares it with the ledger.
- `POST /api/audit/sweeps` checks every record in the background. `GET /api/audit/sweeps/:id/findings` lists those that differ.
- `GET /api/audit/history/:type/:id` gives a record's full ledger history with who sent each transaction.
- `GET /api/audit/events` lists ledger activity newest first (staff), filtered to one kind of record (`type`) or one record by its number or id (`q`, of any kind when no type is given); each event lists the records it names.
- `GET /api/audit/log` lists every write request: who, which route (`route` finds that route or any under it), the outcome. Entries cannot be changed or deleted, and a request the client abandoned is logged as `aborted`.

### Rate limits and compression

Each address may send `THROTTLE_LIMIT` requests a minute (100 by default), and `AUTH_THROTTLE_LIMIT` (10) to the routes that take a password or a code: sign-in, demo sign-in, password change and reset, email codes. The public price routes (the markets, a product's book and its history) have their own `PUBLIC_THROTTLE_LIMIT` (60) on top, since anyone may call them; for callers who are not signed in their answers are also reused for `PUBLIC_CACHE_SECONDS` (10) and marked `Cache-Control: public` for as long, while signed-in callers (the app sends its token) always get a fresh one. Renewing a session (`POST /api/auth/refresh`) is not among them: a refresh token is a 256-bit secret, not something to guess, and every app load and renewal calls it. In Bangladesh many phones reach the internet through one carrier address, so before going live, put the app behind a proxy that passes the real client address (and set Express's `trust proxy`), and choose limits for the traffic expected.

Answers are gzip-compressed (JSON shrinks 5 to 10 times, which matters on phones), except sign-in and session answers under `/api/auth/`: they carry tokens, and compressing secrets next to what a request sends can let their length give them away (BREACH).

## Tests

| Command | Needs | Covers |
|---|---|---|
| `npm test` | nothing | Unit tests: every service, the money and fingerprint maths, CSV, ID checks |
| `npm run test:cov` | nothing | The same, with coverage in `coverage/unit` |
| `npm run test:e2e` | nothing | The HTTP pipeline: validation, errors, security headers, rate limits |
| `npm run test:chain` | the database from `.env` (the tests start their own chain) | Every module end to end through HTTP, the real contracts and the database |
| `npm run test:chain:cov` | as above | The same, with coverage in `coverage/chain` |
| `npm run test:all:cov` | as above | All three with coverage, merged by [scripts/coverage-report.mjs](scripts/coverage-report.mjs): prints the totals and every line no test runs, and fails below the floor (100% lines and functions, 99% statements, 90% branches) |

The merged report leaves out code generated from the contracts, the migrations, and the branches TypeScript invents for decorator metadata (`typeof X === "function" ? X : Object` for each imported parameter type). Last measured (5 Dec 2026): 795 tests (540 unit, 17 HTTP pipeline, 238 chain); 100% of lines and functions, 99.4% of statements, 92.6% of branches. Every function (and with it every command-line script) runs under some test.

Chain tests run one file at a time. Each run starts its own Hardhat node on port 8546, deploys the contracts there (deployment id `chain-tests`) and stops the node at the end, so the tests never move your local chain's clock or compete with your running backend for its keys. Each file works in its own throwaway database schema, which it drops at the end, and indexes only the blocks it creates. Your own data is never touched. The full chain suite takes about five minutes. Port 8546 must be free; a node left by a killed run is stopped at the next start.

The chain suite fails if code sends a second query on a database connection that is still busy with one, such as two queries at once inside a transaction. pg only warns about this today, and its next major version will make it an error.

## Load test

`npm run load` (with `K6=/path/to/k6` if k6 is not on the path) runs a mixed day against a throwaway copy of the exchange and writes a report. Nothing touches your chain, backend, schema or uploads. [load/run.sh](load/run.sh) does it all:

1. Starts its own Anvil chain on port 8546 (run as the dev chain is: 15 s blocks, mixed mining) and deploys the contracts there (deployment id `load-test`).
2. Resets its own schema, `load_test`, in your database with the sample data. [load/setup.cjs](load/setup.cjs) then adds 200 sellers, each holding a confirmed 1,000 kg receipt, and 200 buyers, each paid in ৳5,000,000. All of it goes through the real services. Change the numbers with `LOAD_SELLERS`, `LOAD_BUYERS`, `LOAD_SELLER_KG`, `LOAD_BUYER_TAKA` and `LOAD_LOTS`.
3. Starts a second backend from the build on port 3100, with every rate limit raised: all the traffic comes from one address.
4. Runs [load/day.js](load/day.js) under k6. Half the people are visitors to the public price pages and 35% browse signed in. The other 15% trade: they place buy and sell orders at the day's price, so the orders meet, and sometimes take one back. Everyone waits 2 to 5 s between pages. The number of people ramps through [load/stages.json](load/stages.json): 10, 25, 50, 100, 200, 400, 600, 800, with 2 minutes at each (`LOAD_STAGES` names another schedule). [load/watch.mjs](load/watch.mjs) samples every 5 s: the CPU of the backend, the chain and Postgres, database connections, orders waiting for the ledger, and how far the indexer trails.
5. [load/report.mjs](load/report.mjs) writes `report.md` to the work folder (`LOAD_WORK`, else a temporary one). Then the chain, the backend, the schema and the deployment are removed. The raw results are kept only with `LOAD_KEEP=1`.

Ports 8546 and 3100 must be free, so don't run it alongside the chain tests. **It writes several GB to the database while it runs, and a full disk takes Postgres down with it.** It refuses to start with less than 10 GB free on the database's disk (`LOAD_MIN_FREE_GB`).

**Last run (9 Dec 2026, everything on one 8-core laptop):**

| People | Requests/s | Median | 95th | 99th | Failed | Placing an order (median / 95th) | Chain CPU |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 4 | 2 ms | 14 ms | 32 ms | 0 | – | 0% |
| 50 | 21 | 2 ms | 17 ms | 278 ms | 0 | 243 ms / 349 ms | 6% |
| 100 | 40 | 4 ms | 205 ms | 416 ms | 0 | 271 ms / 4.2 s | 19% |
| 200 | 80 | 4 ms | 106 ms | 2.5 s | 0 | 533 ms / 4.3 s | 39% |
| 400 | 149 | 5 ms | 1.2 s | 5.1 s | 3 of 17,800 | 4.0 s / 6.9 s | 78% |
| 600 (first minute) | 225 | 5 ms | 914 ms | 5.2 s | 0 | 4.4 s / 6.9 s | 100–110% |

- **Where answers pass 2 s:** only placing an order does. Its slowest 5% pass 2 s from 100 people, and the typical one from 400 people. Everything else stays fast up to 600 people: pages, prices, books, dashboards and sign-in, with 95% answered in under 1.5 s. The 95th percentile of all requests never passed 2 s.
- **Where errors start:** nothing gave way under load up to 600 people. At 400, three orders of about 17,800 requests got a 500. Two trades settling at once updated the same balances in opposite order and deadlocked in `CashLedgerSync.orderMove`. The ledger was right and the database copy was retried, but the trader saw an error. Taking the balance rows in a fixed order would end it.
- **What gives first:** the chain node. At 400 people it used 78% of a core, and at 600 a full core. A buy order is answered once the ledger has it, so orders queue behind the node. The backend reached about 70% of its one core, Postgres about 25%, and at most 11 database connections were busy. The pool has pg's default of 10, so it would be the next limit.
- **Not measured:** the run was stopped at 600 people, because the laptop's disk filled. Postgres went down, and the 800-person step measured only that. A real ledger network has its own block times and limits, so these numbers say where this code gives, not what production will carry. The machine running the load also ran everything else.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Invalid environment configuration: …` at startup | A setting is missing or malformed; the message names it. Compare with `.env.example`. |
| `Contract deployment does not match the chain` at startup | The node was restarted without redeploying, so the contracts are gone. Run `npm run data:reset -- --yes …` (or redeploy, then reset the database). |
| `Blockchain node … is not reachable yet` in the log | Start it: `npm run dev` at the root (Anvil, keeping its state across restarts), or `cd ../contracts && npx hardhat node --network devChain` (keeps nothing). The API starts anyway; ledger calls answer 503 until the node is up. |
| Health shows a growing `indexerLag` | Check the log for indexer errors. On a remote node, lower `INDEXER_BATCH_BLOCKS`. |
| Chain tests slow down over weeks of use | The local node keeps every block from every run. Stop it, start it again, then redeploy. |
| A registration answers 503 `REGISTRATION_UNCONFIRMED` | The ledger did not confirm in time. It is confirmed automatically when the transaction lands, or use the participant's sync action. |
| `PAYMENT_REF_ALREADY_USED` | That bank reference was already recorded for another payment. The ledger refuses a reference twice, even after the database was reset. |
