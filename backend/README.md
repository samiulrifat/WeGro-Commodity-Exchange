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

The super admin holds every office power: whatever an admin, Accounts or an auditor may do, including accepting buyers' payments, paying sellers, every step of WeGro's loans (Operations', CRM's and Accounts'), setting opening prices and the commission rate. Staff approvals never need the super admin's on top. The super admin does not act as people outside the office (buyers, sellers, warehouse operators and partner banks' staff), or as a quality inspector. Rules that a second person checks still apply: bank details the super admin entered are verified by someone else.

This is built in centrally, so new sections inherit it: the role guard lets the super admin through wherever an office role is listed (`actsAs` in `src/modules/users/roles.ts`), and on the ledger `AccessGuarded._hasRole` does the same for the super admin's key, which records itself as `SUPER_ADMIN_ID` where a participant id is kept.

### Registering people

Staff (admins, Accounts, auditors, quality inspectors, and lenders: each placed at one partner bank) are registered by the super admin; sellers, buyers and warehouse operators by an admin. `POST /api/participants/check` runs the ID check and the duplicate checks of a registration without saving anything, so the registrar confirms before it goes on the ledger. Each check carries a `reason` (the `IdCheckReason` list in the API docs) and its `params`, worded in the app. A registration answers with the temporary password once and texts it to the person in the language chosen for them (`smsSent` says whether the SMS went out); a reset does the same. If the ledger is slow to confirm, the person is saved as `submitted` all the same and the password still handed over; the indexer or sync confirms them.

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

Traders pay WeGro, never each other. WeGro's accounts to pay into are kept by the super admin and Accounts (`/api/payment-accounts`: the branch picked from the bank list, one account per branch and number, retired rather than deleted) and shown to buyers while in use (`GET /api/payment-accounts`). Each is marked as taking buyers' trade payments or not (`holdsBalances`, shown as Takes Buyers' Payments): buyers see only those. `GET /api/payment-accounts?for=balances` gives the accounts to pay into, `for=other` the exchange's own.

### Buyer payments

A trade waits for its buyer's payment (`awaiting_payment`, below). The buyer pays into one of WeGro's accounts and sends proof (`POST /api/trades/:id/proofs`, multipart: `paymentAccountId`, `amount`, `transferredOn`, `method`, the bank, district and branch paid from with its routing number or cash, an optional note, and 1 to 3 photos or PDFs as `files`). Part payments are allowed. Sending one pauses the trade's 5-day clock on the ledger (`pausePaymentClock`). One Accounts person (or the super admin) checks it against the bank statement. They accept it with the statement reference (`POST /api/trade-proofs/:id/accept`) or reject it with a reason (`…/reject`). Once accepted proofs cover the trade's total, the payment is confirmed on the ledger (`confirmPayment`, several references combined, fingerprinted if too long) and the kilograms move to the buyer. With nothing left under review, the clock runs on (`resumePaymentClock`). While nothing was sent, Accounts may still confirm a payment directly (`POST /api/trades/:id/confirm-payment`, with the reference). Money accepted for a trade that lapsed is a refund due, and Accounts records the refund's reference (`…/refund`). `GET /api/trade-proofs` lists proofs for the office by `tab` (under review, accepted, rejected, refund due, refunded), found by the buyer; `GET /api/trades/:id/proofs` gives a trade's to its buyer and the office, and the files are at `GET /api/trade-proofs/files/:fileId`. Every bank reference goes on the ledger only as a fingerprint, used once across payments in and out (`PAYMENT_REF_ALREADY_USED`).

### Seller payouts

Each paid trade has a payout for its seller (`GET /api/trades/:id/payout`, to the seller and the office, never the buyer):
- the **Realized Payable**, from the trade's price, set when its payment is confirmed;
- WeGro's **commission**, at the rate in force then;
- any **Other Costs** Accounts adds as line items (`POST /api/trades/:id/costs`, `DELETE …/costs/:costId`; the seller is told);
- the **Final Payable**, what is left.

The rate is on the ledger: 1% to start, at most 10%, and only the super admin changes it (`GET`/`PUT /api/payouts/commission`). Accounts pays the Final Payable into the seller's verified bank account and records the reference (`POST /api/trades/:id/payout`). The ledger records each payout once, only as fingerprints of the amount and the reference. A seller without verified bank details waits (`SELLER_NO_BANK_ACCOUNT`). `GET /api/payouts` lists them for the office by `tab` (to pay, paid), found by the seller.

When a receipt is put up For Sale, its **Expected Payable** is worked out and kept with it: kilograms × the product's 7-day average price of paid trades, weighted by kilograms (else the last close, else the reference price), shown with the commission off too.

### Warehouse

Sites are the warehouses and cold stores WeGro works with. An admin adds one (`POST /api/warehouse-sites`), changes its details (`PATCH /api/warehouse-sites/:id`; the new fingerprint goes to the ledger, `updateSite`) and closes or reopens it (`…/:id/close`, `…/:id/reopen`; `setSiteClosed`). A closed site takes no new goods or operators; the receipts it holds stay valid and its operators still re-check and release them. Operators are put at a site with `PUT /api/warehouse-operators/:operatorId` (`siteId: null` removes them). Quality inspectors are assigned by an admin with `PUT /api/warehouse-sites/:id/inspectors/:inspectorId` and taken off with `DELETE` on the same path (both change nothing if already so; `INSPECTOR_INVALID` for anyone but a verified inspector). An inspector may cover several sites and a site have several inspectors; each site lists its `inspectors`. An inspector sees only the sites they cover and the receipts there; they issue the QCs there and confirm or reject the re-checks operators record. A site's size is its number of lots (`lotCount`, each of 10 units, a unit a fixed piece of floor; `capacityKg` is a nominal figure worked out from it at 100 kg a unit), never fewer than the highest lot holding crop (`LOTS_IN_USE`). Sites are searched by words of the name, the address or the district (`q`) and filtered by `state` (open, closed).

Crop is checked before it is taken in. An inspector of the site finds the seller by the phone number they give (`GET /api/warehouse-receipts/depositor?phone=`: only an exact match on a verified seller, and only their id and name come back). They issue a **QC** (quality certificate) on the ledger (`POST /api/quality-checks`: `siteId`, `sellerId`, `productCode`, a standard product kept at the site, else `PRODUCT_NOT_AT_SITE`; `unitKg`, the kg one warehouse unit holds of this crop, a whole number from 10 to 200; `quantity`, a whole number of those units, else `QUANTITY_NOT_WHOLE_UNITS`; `checkedOn`; `bagCount`; and `readings`, one for each of the product's quality limits, each within it, else `READING_OVER_LIMIT`, `READING_MISSING` and the like). Crop that fails gets no QC. A QC is valid for 7 days and used by one intake; the inspector may withdraw an unused one with a reason (`…/:id/withdraw`). `GET /api/quality-checks` lists them for the office, the site's staff and the seller (their own), by `status` (`issued`, `used`, `withdrawn`; an issued one past its last day shows `expired`). The site's operator then takes the crop in against the seller's open QC (`POST /api/warehouse-receipts`: `qualityCheckId`, `intakeDate`, `expiresOn`). The crop is placed in free units of the site's lots, partly used lots first (`WAREHOUSE_FULL` when it does not fit), and the receipt is issued at once for the QC's weight. The QC's last valid day is checked again then. One person holds one staff role, so the inspector and the operator are always two people.

A new receipt's purpose is `not_chosen`, and it can't be sold or collected until its holder chooses (`POST /api/warehouse-receipts/:id/purpose`: `for_sale`, `new_loan` or `loan_settlement`; loan purposes only for a verified seller). Crop bought on the exchange starts `for_sale`. For Sale crop can move to a loan purpose when nothing of it is held for orders or collection (`PURPOSE_PARTS_HELD`); New Loan goes back to For Sale once no loan is open. Selling, order locks and collection need For Sale. `GET /api/warehouse-receipts?purpose=` filters by it.

`GET /api/warehouse-sites/:id/lots` is the site's lot register: each lot's filled units, with the receipt, product and holder of each, searched (`q`) and filtered by `productCode`; each receipt shows where its crop is now (`heldIn`). Receipts are searched by the owner's name words or the printed number (`WR-` and the id's first eight characters; `q`), and `expiresBy` lists those still held that expire on or before a day (the app uses today + 14 for Expiring Soon). An operator of the site re-checks a receipt with a reading for each limit and a later last day (`…/:id/extend`; one waiting at a time, `RECHECK_PENDING`), and an inspector of the site confirms it, extending the term, or rejects it (`…/:id/recheck/confirm`, `…/:id/recheck/reject`); `recheckPending=true` lists those waiting. An ask holds kilograms on its receipt (`heldForOrders`), a trade waiting for payment holds what it sold (`awaitingPayment`), and so does a collection under way (`releasing`, below); none of them can be sold or collected twice. When part of a receipt is sold and paid for, those kilograms move to a new receipt for the buyer (`partOfLargerReceipt`), and a receipt sold whole is `sold_out`. Anyone can check a receipt by its QR without signing in (`GET /api/verify/receipts/:id`, `…/qr.svg`).

### Collecting crop

Taking crop out of the warehouse takes two people, like taking it in. The holder of an issued For Sale receipt (past its term or not) asks for whole units of the receipt (its `unitKg`) of what is not held for sell orders or a trade (`POST /api/releases`: `receiptId`, `quantity`, and `collector`, a name and mobile number, when someone else will collect; `RELEASE_QUANTITY_INVALID` otherwise). The ledger sets those kilograms aside at once (`requestRelease`), one open request per receipt (`RELEASE_OPEN`; the receipt's `openReleaseId` points to it). A 6-digit gate code goes by SMS to whoever collects, and the holder sees it in the app too; it is kept encrypted. At the gate an operator of the site enters the code with what was handed over and what it went out on (`POST …/:id/hand-over`: `quantity`, whole units, at most what was asked; `code`; `notes`): the hand-over goes to the ledger with the operator's key (`recordHandover`) and the holder's confirmation with the holder's key (`confirmRelease`), so the kilograms leave the receipt there and then, and what was asked but not handed over is free again. A receipt left with nothing is `collected`, and its units are freed. Five wrong codes lock it (`RELEASE_CODE_WRONG`, then `RELEASE_CODE_LOCKED`); the holder sends a new one (`POST …/:id/code`, at most once a minute, `RELEASE_CODE_TOO_SOON`). The holder takes a request back until the hand-over (`POST …/:id/cancel`). The holder or the site's operator disputes an open one with a reason (`POST …/:id/dispute`), and an admin settles it with the kilograms that left, 0 for none, and a reason (`POST …/:id/resolve`). Reasons and the collector are kept on the ledger only as fingerprints.

`GET /api/releases` lists a trader's own, an operator's site's, and everyone's for the office (admins and auditors), filtered by `status` (`open` is requested, handed over and disputed; open ones oldest first, the rest newest first) and found by the printed receipt number, the product's code or name words, or, for the site and the office, the holder (`q`). `GET /api/releases/:id` gives one; anyone else gets `RELEASE_NOT_FOUND`. A collection's history and checks use record type `release`. The operator sees the holder and the collector, as at intake; a trader never sees who held the crop before them.

### Standard products

A standard product is what the exchange trades: one crop, of one quality, at one warehouse site (`MAIZE-BOG`: maize at Bogura with at most 14% moisture). Two qualities of one crop are two products; there is no grade. Its code, crop (storable and counted in kg, else `NOT_STORABLE` or `CROP_NOT_IN_KG`), variety, quality limits and site never change once defined. Its lot is always 1,000 kg, one warehouse lot (`LOT_SIZE_FIXED`). Its names and terms may change: price unit (a catalog unit of the crop's kind, and how many crop units it stands for; the lot must be a whole number of them), tick (taka), daily price limit (percent of the last close) and sort order.

- Everyone signed in reads them: `GET /api/products` (`q` finds words of the name, variety, crop, code or site; filters `produceCode`, `siteId`, `status`), `GET /api/products/:code` and `GET /api/products/:code/versions`, every version of the terms the ledger holds.
- An admin defines one (`POST /api/products`; the site must be registered and open), changes it (`PATCH /api/products/:code`) and pauses or resumes trading (`…/:code/pause`, `…/:code/resume`). Each change of terms, pausing and resuming included, is a new version on the ledger (`ProductRegistry.setTerms`); a change of sort order alone stays off the ledger. If the ledger refuses, the database is put back as it was.
- Quality limits are "at most" values for the fixed `QualityMeasure` list (moisture, foreign matter, broken, damaged and immature grains and other varieties in %, aflatoxin in ppb).
- Product history and checks use record type `product` with the code as its id.

### The exchange

Standard products trade on one order book each (`OrderBook` on the ledger), linked to the warehouse receipts. A match is a trade that holds the seller's kilograms until the buyer's payment is confirmed. Buyers and sellers are traders here; the office sees everything.

- **The market.** `GET /api/markets` lists the products with the last price, the reference price and the best bid and ask (`q` finds a code or words of the name or variety), and `GET /api/products/:code/book` gives the best prices on each side with the kilograms and number of orders waiting at each, never who, plus today's price limit (`low`, `high`). Both are open without signing in. Each day's limit is measured from the last trade price before today (Dhaka time); until a product first trades, an admin sets its opening price (`PUT /api/products/:code/opening-price`; `OPENING_PRICE_LOCKED` once it has traded), and it takes no orders without one (`ORDER_NO_OPENING_PRICE`).
- **Price units.** Every answer with a price (markets, books, history, orders, trades) says what it is per: `priceUnit` (the catalog code), `priceUnitSymbol` and `priceUnitSymbolBn` (so pages that cannot read the catalog, such as the public ones, can word it), and `priceUnitSize`.
- **Prices.** Each product in the markets list and its book carries `day`: the change from the previous close (`referencePrice`, the last price before today, which also sets today's limit) to the last price, in taka and percent, and today's high, low, kilograms and number of trades. `GET /api/products/:code/history` gives its trading by day, oldest first: each day's first and last trade price, its highest and lowest, its kilograms and trades, over `range` 1m, 3m (the default), 1y or all (30, 90 or 365 days to today, or every day); days without a trade are left out. Days are Dhaka days, and every figure comes from the trades copied from the ledger. All three routes are open without signing in.
- **Orders.** A buyer bids (`POST /api/orders/bids`: `productCode`, `quantity` in any whole kg from 10, `price` per price unit on the product's tick, `endsOn`); no money is held. Anyone holding an issued For Sale receipt asks (`POST /api/orders/asks`: `receiptId` instead of the product, and `minQuantity`, the least one trade may take), which holds the kilograms on the receipt (`ORDER_RECEIPT_SHORT`). Prices outside the day's limit, off the tick, or on a paused product are refused, and an order ends at the end of its `endsOn` day, at most 30 days ahead and never after its receipt's term (`ORDER_END_INVALID`).
- **Matching.** An order trades at once with whatever it meets on the other side, best price first and oldest first at a price, at the waiting order's price; what is left waits. The ledger makes at most 20 trades per transaction; the rest is carried on at once and by the `order-matching` job. A trader cancels their own waiting order (`POST /api/orders/:id/cancel`), which releases what is left; the `order-expiry` job closes those past their end. An order whose owner is no longer verified, or whose receipt can no longer be sold, is stopped (`stopReason`).
- **Payment.** A trade waits for payment (`awaiting_payment`), its kilograms held on the seller's receipt, for 5 days by the ledger’s clock (`dueAt`); the clock pauses while a proof is under review (Buyer payments, above). Paid (`paid`), the kilograms move to a new receipt for the buyer, For Sale. Unpaid past the deadline, the `trade-expiry` job ends it (`expired`) and the kilograms go back to the seller's receipt, free to sell again. A sale made within a receipt's term completes even after the term ends. Only paid trades count on the price board, the history and the next day's limit, from when they were paid.
- **No fees.** Buyers pay only the price; WeGro's commission comes off the seller's payout (Seller payouts, above).
- **Lists.** `GET /api/orders` and `GET /api/trades` give a trader their own, newest first, and the office everyone's; orders are filtered by `status` and `side`, and both are found by a product's code or name words (`q`; trades also by an amount, and for the office by a trader). `GET /api/orders/:id`, `…/:id/trades` and `GET /api/trades/:id` give one.

Buyers and sellers never learn who the other is, before or after a trade. A trader sees only their own side of a trade (`mySide`, `net`); only the office gets both sides with the people (`buy`, `sell`). The book shows quantities, never owners, and searching by a person works only for the office.

### Lenders

`LoanBook` on the ledger keeps the lenders. WeGro is lender #1 from its deployment, with no staff: its office acts for it (Operations, CRM and Accounts for its loans; the super admin holds all three). The super admin adds a partner bank by picking it from the bank list (`POST /api/lenders`: `bankCode`, the name comes with it, and `nameBn`; one lender per bank, `LENDER_BANK_TAKEN`). They can change its Bengali name (`PATCH /api/lenders/:id`) and stop or restart its new loans (`POST …/:id/active`). Lender is a staff role: the super admin registers each staff member with their bank (Registering people, above), and they are placed there for good on the ledger. If the ledger was slow, `POST /api/lenders/:id/staff` places them. `GET /api/lenders` (the office) lists them with their staff and the crop each holds; a lender's staff read their own with `GET /api/lenders/mine`. A lender's id can hold receipts: crop taken in a settlement or on a default.

### Loans

A seller borrows against a New Loan receipt. They apply to WeGro or a partner bank taking new loans (`GET /api/loans/lenders`; `POST /api/loans`: `receiptId`, `lenderId`, `amount`, `termMonths`, an optional `note`). The receipt is then held (pledged) on the ledger until the loan closes, one application or loan per receipt at a time (`LOAN_RECEIPT_TAKEN`). The seller may withdraw while it waits (`POST /api/loans/:id/withdraw`). The bank's staff decide their own bank's applications and see their applicants' full ID details (`borrowerDetails`). WeGro's go through its office instead (below). One person decides at a time (`LOAN_DECIDING`):
- **Approving** (`…/:id/approve`: `amount`, `ratePercent` a year, `dueDate`, `paymentReference`) records the loan. The money is paid outside the exchange, and its reference is kept only as a fingerprint, used once.
- **Declining** (`…/:id/decline`) needs a `reason`.

WeGro's applications go step by step, each step on the ledger and only that step's team allowed (`LOAN_NOT_YOUR_STEP`; out of turn, `LOAN_WRONG_STATUS`; `approve` on a WeGro loan, `LOAN_WEGRO_STEPS`). Operations and CRM see only WeGro's loans, with the applicant's ID details; each loan says whose step it waits for (`waitingFor`: operations, crm, seller, accounts) and whether it is the reader's (`myStep`):
1. **Operations** records it and sends it to the CRM team (`…/:id/record`, an optional `note` for CRM, which the seller doesn't see): status `recorded`.
2. **CRM**, anyone on the team, sets the terms (`…/:id/recommend`: `amount`, no more than asked, else `LOAN_ABOVE_ASKED`; `ratePercent`; `dueDate`), or declines it with a `reason`. All that was asked goes straight to Accounts (`accepted`); less waits for the seller (`recommended`, the terms under `recommended`).
3. The **seller** accepts lower terms (`…/:id/accept`) or withdraws. They may withdraw at any step before the money.
4. **Accounts** disburses it (`…/:id/disburse`: `paymentReference`, a fingerprint used once), and the loan runs from that day; or sends the terms back to CRM (`…/:id/send-back`, a `reason`, which the seller doesn't see), back to step 2.

Each team is told when its step comes, and the seller at each outcome. The receipt stays the seller's but held all along.

Withdrawn or declined, the receipt stays New Loan for another application. The lender marks a loan repaid (`…/:id/repaid`), and the receipt is For Sale again. From the day after the due date the lender may claim on default (`…/:id/default`, else `LOAN_NOT_DUE`) and take the whole receipt. Each loan shows the amount due as a guide: simple interest from the day lent. `GET /api/loans` lists the office's all, a lender's own bank's, and a seller's own, by `tab` (`waiting`, `active`, `closed`), found by the seller, the lender or the crop. A loan's history and checks use record type `loan`.

### Loan settlements

A seller who owes WeGro a loan chooses Loan Settlement for a receipt, and WeGro's Output team agrees with them a price for that crop (`/api/loan-settlements`). `GET …/waiting` lists the receipts waiting for a first offer, searched by the seller or the crop. On one (`GET …/receipt/:receiptId`, which also gives a price guide: the product's last price, else its reference price; `commissionBps`, the rate now; and `loans`: the seller's running WeGro loans on the exchange, each with `amountOwed` today, the amount lent with simple interest or what an earlier settlement left owed), Output sends `POST …/offer` with `receiptId`, either `loanId` (one of those loans) or `loanReference` (a loan made outside the exchange, kept only as a fingerprint; `SETTLEMENT_ONE_LOAN` if both or neither), `amountOwed` and `pricePerKg`. A loan that is not the seller's running WeGro loan is refused (`SETTLEMENT_LOAN_NOT_RUNNING`). The seller then accepts (`POST …/:id/accept`), turns the terms down (`POST …/:id/reject`: the receipt is theirs to choose again, Not Chosen, and the loan keeps running) or asks a higher price (`POST …/:id/counter` with `pricePerKg`, higher than offered, else `SETTLEMENT_PRICE_NOT_HIGHER`). Output accepts that price (`…/accept`) or offers new terms (`…/offer` again), and confirms what both agreed (`POST …/:id/confirm`); a step out of turn is `SETTLEMENT_WRONG_STEP`. Each offer and answer is kept (`steps`), and nothing is taken until Output confirms, on the ledger. WeGro's commission comes off at the trades' rate on what it takes, before the loan: WeGro takes the whole units of the receipt whose worth, less the commission, covers the amount owed, rounded up, as a receipt of its own. The rest stays the seller's, For Sale. Crop worth less than the loan and commission is all taken, and what is still owed is recorded (`stillOwed`). A loan on the exchange that is covered is repaid in the same ledger call: its receipt is For Sale again, and the seller is told as for Mark Repaid; one not covered keeps running, its receipt still held, and the next settlement is offered what is left. What is over (`extra`) is paid to the seller by Accounts from Settlement Payouts (below). A seller who owes WeGro nothing gets the receipt back from Output with a reason (`POST …/return`), Not Chosen, to choose again. `GET /api/loan-settlements` lists them by `tab` (`open`: being agreed; `settled`; `returned`, with those turned down), and `GET …/:id` gives one, to the office and its seller. A settlement's history and checks use record type `settlement`.

### Settlement payouts

What a settlement leaves over is paid apart from trades' payouts (`/api/settlement-payouts`, tag Settlement Payouts). `GET` lists them for the office by `tab` (`to-pay`, `paid`), found by the seller; `GET …/:id` gives one to the office and its seller: the worth of what WeGro took, the commission, the loan paid, `extra`, Accounts' Other Costs (`POST …/:id/costs`, `DELETE …/:id/costs/:costId`) and the Final Payable left. Accounts pays it into the seller's verified bank account with the reference (`POST …/:id/pay`; `SELLER_NO_BANK_ACCOUNT` without one, `SETTLEMENT_NO_PAYOUT` when nothing is over); the ledger records it once, only as fingerprints (`recordSettlementPayout`).

### A lender's own crop

Crop a lender holds (WeGro's taken in a settlement, a bank's claimed on a default) is For Sale, and is worked on by who acts for the lender, as `LoanBook.actsFor` says: admins and the super admin for WeGro, a bank's own Lender staff for that bank. `GET /api/warehouse-receipts?lenderHeld=true` is the lender's own section: only what the lender holds (WeGro's for the office and auditors, a bank's for its staff; nothing for anyone else). A receipt's `owner.kind` is `lender` with its name, and `actsForHolder` says whether the caller may act on it. They sell from it (`POST /api/orders/asks`, the order the lender's: buyers still see only the exchange; cancel as any owner) and collect it (`POST /api/releases`, always with a named `collector`, else `COLLECTOR_REQUIRED`; the code goes to the collector, and the hand-over is confirmed with the key of who asked, `requestedById`). WeGro's own sales take no commission and are never paid out (`NoPayoutToWeGro`; not in `GET /api/payouts`). A bank's sales are paid like a seller's, 1% commission and the rest into the bank's account, entered and verified on the bank (`/api/bank-accounts`, the bank as the payee); its staff see the payout (`GET /api/trades/:id/payout`). Notes to a lender go to the people acting for it.

### Market surveillance

Four rules look for trading that may need a closer look; they only raise alerts, never block or undo anything, and nothing about them is on the ledger.

- **The rules.** A trade far from the recent price (from the average of the hours before it, else the last price before it, else the opening price); two accounts that keep trading with each other (trades between them in the days up to a trade); a sudden price move (the biggest rise or fall from any price in the minutes before a trade); one account holding most of a product's issued receipts, open buy orders or open sell orders (once the product has at least the set kilograms).
- **When they run.** The `surveillance-trades` job checks each trade once, in the order they were copied from the ledger, keeping its place in `surveillance_cursor`; the `surveillance-holdings` job looks at holdings. An open alert on the same product, pair or holding gathers later trades (`hits`) rather than a new alert being raised; after it is closed, a pair is counted afresh from the trade after its last one. A holding alert whose share falls back is marked ended (`endedAt`) but stays open until reviewed, and a closed one is not raised again until that holding has ended. Trades are kept against their alert by number, with no link to the trades table, so a reindex of the ledger copy leaves alerts as they were.
- **Thresholds.** One set for the whole market, each rule on or off: `GET /api/surveillance/settings` (admins and auditors), `PUT` (admins; percentages in taka-style text such as `"5.00"`, the rest whole numbers). Each change is kept with who made it and the values before and after (`GET /api/surveillance/settings/changes`, found by who). They start at 5% from the 24-hour average, 5 trades in 7 days, a 5% move in 60 minutes, and 50% of a product with at least 5,000 kg.
- **Alerts.** Auditors (and the super admin) are told of each new one and see it in the dashboard's Open Surveillance Alerts queue. `GET /api/surveillance/alerts` lists them, latest first, by `status` and `rule`, found by a product's code or name, a trade number (`#123`) or a person (an account it names, or either side of a trade it counts); `GET /api/surveillance/alerts/:id` adds its latest 100 trades with both sides' names; `POST /api/surveillance/alerts/:id/close` takes an `outcome` (`no-issue` or `referred`) and a `note` (`ALERT_CLOSED` if it already is). Admins do not see alerts.

### Notifications

Every ledger event this backend sends notifies everyone connected with it: whoever must act next ("action"), and the people the record belongs to ("outcome"). For example, a seller when a receipt is issued to them, a trader when their order part fills, fills, expires or is stopped, a buyer when a receipt comes to them from a trade, a site's operators when crop waits to be handed over, the holder when it is collected (even though their own key confirmed it at the gate), admins and the other side when a collection is disputed, the holder and the site when an admin settles it, a seller when a QC is issued to them, Accounts when a buyer sends a payment proof, the buyer when it is accepted or rejected, both sides when a trade is paid or lapses, a seller when Other Costs are added or they are paid, the lender and the seller at each step of a loan, the seller when Accounts settles their WeGro loan with crop or returns the receipt, and an inspector given a site or taken off one. The person who did it is left out (they know); they are found by the transaction's sending key. Order fills are the exception: a trader whose new order met a waiting one is told it part filled or filled like the waiting order's owner, since the market filled it, not they. The super admin is told only of what they alone act on (staff registrations and staff detail changes) plus system alerts, which go to the super admin and admins. Reminders before warehouse storage ends come from a job. Each person reads their own: `GET /api/notifications` (newest first, `before=` for older, `unread=true`), `GET …/unread-count` for the bell, `POST …/:id/read` and `…/read-all`.

### Dashboard

`GET /api/dashboard` (super admin, admins, Accounts, auditors, Operations, CRM, Output) gives, in one call: the queues the caller's role acts on (super admin and auditors see every queue: registrations, bank details, open sites without a quality inspector, disputed collections, buyer payments to check, payments to refund, seller payouts to pay, WeGro loans to record (Operations), to set the terms of (CRM) and to disburse (Accounts), loan settlements to offer terms for, to answer and to confirm (Output), settlement payouts to pay (Accounts), and open surveillance alerts, which only they see) with counts and the 5 waiting longest; all-time figures (the value traded, receipts in store, people by role); and 12-month trends (traded, receipts issued). Each waiting item carries `params`, its values by queue (money in taka), so the app words it in the reader's language; `title` and `detail` are the same in English. Figures and trends are worked out at most once a minute.

`GET /api/dashboard/mine` is everyone else's own (buyers, sellers, warehouse operators, quality inspectors, lenders). It gives the queues waiting for them, in the same shape: for a buyer or seller, trades to pay, receipts waiting for their choice, QCs to bring to the warehouse, collections waiting at the gate, receipts whose term ends within 14 days, and loans to repay; for an operator, QCs to take in, collections to hand over at their site, receipts there to re-check before their term ends, and re-checks waiting for an inspector; for an inspector, re-checks to confirm at the sites they cover. A lender's staff see their bank's applications waiting on `GET /api/lenders/mine`. `deadlines` names the queues whose items' `since` is the day they end. A buyer or seller also gets `trading`: open orders (count and the 5 latest), trades (count and the 5 latest, their side only, never the other side's name) and receipts held (count, kilograms, the 5 ending first), from the same services as their own pages. An operator or inspector gets `sites`: each of their sites with its receipts and kilograms in store. The office gets 403 here, and everyone else 403 on `/api/dashboard`.

### Bank details and the bank list

Payees are paid into a bank account (no mobile wallets): sellers, for their payouts. They pick the bank, then the district, then the branch from the official list (`GET /api/bank-list/banks`, `…/banks/:bankCode/districts`, `…/banks/:bankCode/districts/:districtCode/branches`); the branch's routing number comes from the list (`GET /api/bank-list/branches/:routingNumber`), and they add the account number and the name on it. Only the routing number is sent (`PUT /api/me/bank-account`, or an admin's `PUT /api/participants/:id/bank-account`); the bank, branch and district names are taken from the list and kept, encrypted, with the details, so a later list does not change them. New details count once someone other than who entered them verifies them (`GET /api/bank-accounts/pending?q=`, `…/participants/:id/bank-account/verify` or `…/reject`).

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

This loads made-up people (staff, sellers, buyers, warehouse operators and a quality inspector) and opens two warehouses (the inspector covering both). It defines four standard products there (one paused), each with an opening price (paddy and turmeric are taken in at 50 kg a unit, maize and wheat at 100), and adds WeGro's payment accounts and a partner bank, Bangladesh Krishi Bank, with one staff member. Every trader gets verified bank details. Each deposit comes in the way crop does: the inspector issues a QC, the operator takes it in against it, and the seller chooses For Sale (two depositors' crop shares a lot). Each depositing seller's crop then goes through one story: stored, re-checked, traded whole, part sold (the rest of the ask waiting), and an ask and a bid that do not meet. The stored story's receipt runs for ten days only, so its re-check is due. Some work is left waiting: a QC for the operator to take in, a re-check for the inspector, a receipt waiting for its seller's choice, a buyer's half payment under review, and a payment accepted for a trade that lapsed (a refund due). Three receipts have a collection: a tonne waiting at the gate for someone the holder named, 400 kg handed over and collected, and 500 kg disputed by the site. Loans: a New Loan receipt with an application waiting for the partner bank, a running three-month WeGro loan, and a Loan Settlement receipt Accounts already settled (WeGro took 400 kg; 100 kg is For Sale). Each story's prices are the market's last price (an ask a taka above it and a bid a taka below for the orders that wait). On a chain whose clock is in the past (the new chain `npm run dev` starts, 91 days back), it first enters the market's past: up to 90 days of trading in maize, paddy and wheat. Four farmers bring crop in the day before (two more harvests come later), and each day's trades are made at their planned times by moving the ledger's clock forward. Each trade's buyer pays and Accounts confirms it, except every few trades, which are left unpaid and lapse. Accounts pays sellers out two days after payment, now and then less an Other Cost. Prices wander from the opening price a little each day, always on the tick and inside the day's limit, with no trading on Fridays and one sudden maize jump eight days before today that the surveillance rules flag. Traders resell what they bought, and now and then one collects crop at the gate. The plan is in [src/data/seed/history-plan.ts](src/data/seed/history-plan.ts). Then the clock is brought to today and the stories above run. On a chain at today (a reset onto a running chain, or Hardhat), there is no past. Everything goes through the real services. It runs only on the local chain, and it refuses to run a second time; reset first.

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
2. Resets its own schema, `load_test`, in your database with the sample data. [load/setup.cjs](load/setup.cjs) then adds 200 sellers and 200 buyers. Each seller's 1,000 kg is checked by the inspector (a QC), taken in by the site's operator against it, and put up For Sale. Buyers need no money up front: their trades wait for a payment the test doesn't make, as the day's trades would until Accounts confirms them. All of it goes through the real services. Change the numbers with `LOAD_SELLERS`, `LOAD_BUYERS`, `LOAD_SELLER_KG` and `LOAD_LOTS`.
3. Starts a second backend from the build on port 3100, with every rate limit raised: all the traffic comes from one address.
4. Runs [load/day.js](load/day.js) under k6. Half the people are visitors to the public price pages and 35% browse signed in. The other 15% trade: they place buy and sell orders at the day's price, so the orders meet, and sometimes take one back. Everyone waits 2 to 5 s between pages. The number of people ramps through [load/stages.json](load/stages.json): 10, 25, 50, 100, 200, 400, 600, 800, with 2 minutes at each (`LOAD_STAGES` names another schedule). [load/watch.mjs](load/watch.mjs) samples every 5 s: the CPU of the backend, the chain and Postgres, database connections, orders waiting for the ledger, and how far the indexer trails.
5. [load/report.mjs](load/report.mjs) writes `report.md` to the work folder (`LOAD_WORK`, else a temporary one). Then the chain, the backend, the schema and the deployment are removed. The raw results are kept only with `LOAD_KEEP=1`.

Ports 8546 and 3100 must be free, so don't run it alongside the chain tests. **It writes several GB to the database while it runs, and a full disk takes Postgres down with it.** It refuses to start with less than 10 GB free on the database's disk (`LOAD_MIN_FREE_GB`).

**Last run (17 Dec 2026, after the reviewers' corrections; a short schedule, 10 to 100 people, 90 s at each, everything on one 8-core laptop):**

| People | Requests/s | Median | 95th | 99th | Failed | Placing an order (median / 95th) | Backend CPU (max) | Chain CPU |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 4 | 2 ms | 14 ms | 26 ms | 0 | – | 7% | 0% |
| 25 | 10 | 2 ms | 130 ms | 284 ms | 0 | 224 ms / 296 ms | 10% | 3% |
| 50 | 20 | 2 ms | 148 ms | 275 ms | 0 | 212 ms / 322 ms | 15% | 7% |
| 100 | 38 | 2 ms | 187 ms | 303 ms | 0 | 227 ms / 597 ms | 32% | 18% |

Nothing failed, and the 95th percentile stayed under 200 ms. Orders matched into trades that wait for payment (the test pays for none), so receipts' kilograms were held for buyers as they would be. The short schedule was chosen to prove the updated setup (QC first, then intake, then For Sale); it does not look for the breaking point. Run with `LOAD_STAGES` naming a file like [load/stages.json](load/stages.json) with `"people": [10, 25, 50, 100]` and `"holdSeconds": 90`.

**The first version's break test (9 Dec 2026, before the corrections: cash balances and fees, now gone):** up to 600 people, every page answered 95% within 1.5 s and the 95th percentile of all requests never passed 2 s. Placing an order passed 2 s for its slowest 5% from 100 people, because a buy order was answered once the ledger had it and the chain node used a full core at 600 people. At 400 people three orders of about 17,800 requests failed on a deadlock in the cash ledger copy, which no longer exists. The run was stopped at 600 people when the laptop's disk filled and Postgres went down. A real ledger network has its own block times and limits, so these numbers say where this code gives, not what production will carry.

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
