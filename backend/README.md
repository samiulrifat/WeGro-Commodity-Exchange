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

   This deploys the contracts, builds the database schema, empties the photo folder, creates the super admin (you type the password twice), and loads the sample data, writing its people's one-time passwords to `sample-credentials-<time>.csv`. Leave out `--seed` for an empty platform. It works only against the local Hardhat chain and never in production.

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

The super admin holds every office power: whatever an admin, Accounts or an auditor may do, including final approvals (approving listings, confirming payments, recording payouts). Staff approvals never need the super admin's on top. The super admin does not act as people outside the office (buyers, sellers and warehouse operators), or as a quality inspector. Rules that a second person checks still apply: bank details the super admin entered are verified by someone else.

This is built in centrally, so new sections inherit it: the role guard lets the super admin through wherever an office role is listed (`actsAs` in `src/modules/users/roles.ts`), and on the ledger `AccessGuarded._hasRole` does the same for the super admin's key, which records itself as `SUPER_ADMIN_ID` where a participant id is kept.

### Registering people

Staff (admins, Accounts, auditors, quality inspectors) are registered by the super admin; sellers, buyers and warehouse operators by an admin. `POST /api/participants/check` runs the ID check and the duplicate checks of a registration without saving anything, so the registrar confirms before it goes on the ledger. Each check carries a `reason` (the `IdCheckReason` list in the API docs) and its `params`, worded in the app. A registration answers with the temporary password once and texts it to the person in the language chosen for them (`smsSent` says whether the SMS went out); a reset does the same. If the ledger is slow to confirm, the person is saved as `submitted` all the same and the password still handed over; the indexer or sync confirms them.

### Revoking access

Someone verified who leaves (a member of staff who resigned or was dismissed, a business whose contract ended) has their access revoked, not deleted: their records and what they did stay, attributed to them. `GET /api/participants/:id/open-work` lists what they still have open (bank details they entered that wait for verification, receipts they hold, open offers, the warehouse site they run, the sites they inspect), to see before revoking; it does not stop the revocation. `POST /api/participants/:id/revoke` takes a `reason` (`RevocationReason`: resigned, dismissed, contract_ended, left_platform, terms_breach, other) and a `note` (required for other); the super admin revokes staff, an admin everyone else. Their role is revoked on the ledger, every session ends at once, and signing in answers `ACCESS_REVOKED`. Verifying them again restores access. `POST /api/participants/:id/reject` is only for registrations not yet verified.

### Finding people

Lists of people take `q`: a mobile number (phone index), an NID (NID index) or words of a name. Names stay encrypted; each word of a name is kept as a keyed hash (`person_name_tokens`), so typing any whole word finds them, every word typed must be in the name, and nothing is decrypted to search. A part of a word does not match. The words are rewritten whenever a name is saved or changed, and people saved before the index existed are indexed at startup. The same rule (`PersonSearch`) serves every list that shows people.

### Signing up

Buyers and sellers sign up themselves: `POST /api/auth/sign-up/code` texts a code to a number not yet registered, and `POST /api/auth/sign-up` takes the same details as any registration, the roles they choose (`roles`: buyer, seller or both), the code and their own password. Someone choosing several holds them all on one key, on the ledger as in `users.role` plus `users.extra_roles`, and their permissions merge; revoking, restoring and replacing a key cover every role. Being on both sides of the marketplace changes nothing about who knows whom: each deal is judged on its own, nobody may offer on their own listing (`OWN_LISTING`), and `GET /api/offers?side=buying|selling` separates the two. They go through the ID check, are registered and verified on the ledger at once by the platform's key (`selfRegisterParticipant`, which the contract allows only for those two roles), and are signed in. If the ledger has not confirmed them yet, sign-up answers `REGISTRATION_CONFIRMING` like a sign-in would; the `sign-up-retry` job (every `SIGN_UP_RETRY_MS`) sends such registrations again by the platform key, so they can sign in within minutes without anyone stepping in. Every other role is registered for them.

### Email addresses

An email address is optional and signs in like the number (`POST /api/auth/login` with `email` instead of `phone`) once it is confirmed: `POST /api/auth/me/email/code` emails a code, `POST /api/auth/me/email` saves the address with it, `DELETE /api/auth/me/email` removes it. It is stored encrypted with a lookup index (one account per address) and is not part of the ledger fingerprint, so it needs no admin. With `EMAIL_PROVIDER=log` the email is written to the backend log (look for `Email`); production refuses to start without a real provider behind `EmailSender` (`src/modules/auth/email/email-sender.ts`). Codes by SMS and by email share one table, `verification_codes`, each for one purpose.

### Changing one's own details

Everyone sees their own details in full (`GET /api/me/details`) and can ask to change any of them (`POST /api/me/details/change`); the details go through the same ID check as at registration. A new number must first be confirmed by a code sent to it (`POST /api/me/details/phone-code`, then the code with the change). The request waits for an admin, or the super admin for staff (`GET /api/detail-changes`, `…/:id`, `…/:id/approve`, `…/:id/reject` with a reason); approving writes the new fingerprint to the ledger, signed by the approver, and the new number signs in from then on. A new request replaces one still waiting, and the person can take one back (`DELETE /api/me/details/change`). Nobody decides their own. The requested details are stored encrypted until decided. The super admin, who keeps only a name and a number, changes them at once.

### WeGro's payment accounts

Buyers pay WeGro, never the seller. WeGro's accounts to pay into are kept by the super admin and Accounts (`/api/payment-accounts`: the branch picked from the bank list, one account per branch and number, retired rather than deleted) and shown to buyers while in use (`GET /api/payment-accounts`). Each is marked as holding traders' balances or not (`holdsBalances`): pay-ins go only into marked accounts and Marketplace deal payments only into the others, and only marked accounts are counted in the reconciliation.

### Cash accounts

Every buyer and seller has a balance with the exchange, kept on the ledger (`CashLedger`) in poisha: `available` to spend or take out, and `locked` (asked to be taken out; in phase 5, also held for orders). `GET /api/me/balance` gives both, plus pay-ins still being checked (`awaiting`). `GET /api/me/statement` lists every move of the trader's money newest first, each with the balance after it, built from the ledger's own events (so it trails the indexer by a moment), found by amount (`q`). Money moves only with two different Accounts people, and every bank or payment reference is kept on the ledger only as a fingerprint, each used once (`PAYMENT_REF_ALREADY_USED`).

- **Paying in.** The trader pays into a balance account and sends proof (`POST /api/pay-ins`, multipart: `paymentAccountId`, `amount`, `transferredOn`, `method`, the branch paid from or the reference, an optional note, and 1 to 3 photos or PDFs as `files`, like a deal's payment proof). One Accounts person finds it on the bank statement and records it with the amount actually credited and the bank reference (`POST …/:id/record`, which goes to the ledger); a second approves it, crediting the balance (`…/approve`), or either rejects it with a reason (`…/reject`). The person who recorded it cannot approve it.
- **Taking money out.** A trader with verified bank details asks to take out up to what is available (`POST /api/withdrawals`, `amount`), which locks it; the bank account is kept with the request as it was then. They may take it back until it is paid (`…/:id/cancel`). Accounts refuses it with a reason (`…/refuse`, unlocked) or pays it and records the payment reference (`…/pay`); a second person confirms the payout (`…/confirm`, the money leaves the balance) or sends it back to be paid again (`…/return`, with a reason).
- **Lists.** `GET /api/pay-ins` and `GET /api/withdrawals` give a trader their own and the office everyone's, filtered by `status` and found by the trader's name words, phone or an amount (`q`; a number starting with 0 is a phone, never an amount). Each record's proof files are at `GET /api/pay-ins/files/:fileId`.
- **Reconciliation.** Accounts counts what each balance account holds by the bank statement (`POST /api/reconciliations`: a closing balance for exactly the active balance accounts, else `RECONCILIATION_ACCOUNTS_MISMATCH`, and a note). The count is set against what the bank should hold: everyone's balances on the ledger, plus pay-ins credited by the bank but not yet approved, less payouts paid but not yet confirmed. Any difference marks it `mismatch` and tells the super admin and admins. Counts are kept off the ledger with their workings (`GET /api/reconciliations`, found by day `YYYY-MM-DD` or note words, filtered by `status`; `…/:id`), for the office and auditors.

### Warehouse

Sites are the warehouses and cold stores WeGro works with. An admin adds one (`POST /api/warehouse-sites`), changes its details (`PATCH /api/warehouse-sites/:id`; the new fingerprint goes to the ledger, `updateSite`) and closes or reopens it (`…/:id/close`, `…/:id/reopen`; `setSiteClosed`). A closed site takes no new goods or operators; the receipts it holds stay valid and its operators still re-check and release them. Operators are put at a site with `PUT /api/warehouse-operators/:operatorId` (`siteId: null` removes them). Quality inspectors are assigned by an admin with `PUT /api/warehouse-sites/:id/inspectors/:inspectorId` and taken off with `DELETE` on the same path (both change nothing if already so; `INSPECTOR_INVALID` for anyone but a verified inspector). An inspector may cover several sites and a site have several inspectors; each site lists its `inspectors`. An inspector sees only the sites they cover and the receipts there; they confirm or reject the intakes and re-checks operators record. A site's size is its number of 1-tonne lots (`lotCount`, each of 10 units of 100 kg; `capacityKg` is worked out from it), never fewer than the highest lot holding crop (`LOTS_IN_USE`). Sites are searched by words of the name, the address or the district (`q`) and filtered by `state` (open, closed).

An operator records crop coming in for the seller who brought them (`POST /api/warehouse-receipts`: `sellerId`, a verified seller, else `SELLER_NOT_FOUND`; `productCode`, a standard product kept at their site, else `PRODUCT_NOT_AT_SITE`; `quantity` in multiples of 100 kg; and `readings`, one for each of the product's quality limits, each within it, else `READING_OVER_LIMIT`, `READING_MISSING` and the like). The crop is placed in free units of the site's lots, partly used lots first (`WAREHOUSE_FULL` when it does not fit), and the intake waits on the ledger (`pending`) until an inspector of the site confirms it (`POST …/:id/confirm`: the receipt is issued) or rejects it with a reason (`…/:id/reject`: its units are freed). `GET /api/warehouse-sites/:id/lots` is the site's lot register: each lot's filled units, with the receipt, product and holder of each, searched (`q`) and filtered by `productCode`; each receipt shows where its crop is now (`heldIn`). The operator finds the seller by the phone number they give at the counter (`GET /api/warehouse-receipts/depositor?phone=`): only an exact match on a verified seller, and only their id and name come back. Receipts are searched by the owner's name words or the printed number (`WR-` and the id's first eight characters; `q`), and `expiresBy` lists those still held that expire on or before a day (the app uses today + 14 for Expiring Soon). An operator of the site re-checks a receipt with a reading for each limit and a later last day (`…/:id/extend`; one waiting at a time, `RECHECK_PENDING`), and an inspector of the site confirms it, extending the term, or rejects it (`…/:id/recheck/confirm`, `…/:id/recheck/reject`); `recheckPending=true` lists those waiting. An operator marks unsold goods collected (`…/:id/collect`), which frees their units. When part of a receipt is sold, its units move to the buyer's receipt. Anyone can check a receipt by its QR without signing in (`GET /api/verify/receipts/:id`, `…/qr.svg`).

### Standard products

A standard product is what the exchange trades: one crop, of one quality, at one warehouse site (`MAIZE-BOG`: maize at Bogura with at most 14% moisture). Two qualities of one crop are two products; there is no grade. Its code, crop (storable and counted in kg, else `NOT_STORABLE` or `CROP_NOT_IN_KG`), variety, quality limits and site never change once defined. Its lot is always 1,000 kg, one warehouse lot (`LOT_SIZE_FIXED`). Its names and terms may change: price unit (a catalog unit of the crop's kind, and how many crop units it stands for; the lot must be a whole number of them), tick (taka), daily price limit (percent of the last close) and sort order.

- Everyone signed in reads them: `GET /api/products` (`q` finds words of the name, variety, crop, code or site; filters `produceCode`, `siteId`, `status`), `GET /api/products/:code` and `GET /api/products/:code/versions`, every version of the terms the ledger holds.
- An admin defines one (`POST /api/products`; the site must be registered and open), changes it (`PATCH /api/products/:code`) and pauses or resumes trading (`…/:code/pause`, `…/:code/resume`). Each change of terms, pausing and resuming included, is a new version on the ledger (`ProductRegistry.setTerms`); a change of sort order alone stays off the ledger. If the ledger refuses, the database is put back as it was.
- Quality limits are "at most" values for the fixed `QualityMeasure` list (moisture, foreign matter, broken, damaged and immature grains and other varieties in %, aflatoxin in ppb).
- Product history and checks use record type `product` with the code as its id.

### Marketplace

Two kinds of listing are for sale, both a seller's (`seller`, who signs up themselves or is registered by an admin): their warehouse receipt, listed whole (`POST /api/listings/receipt`, only by the seller who owns it, else `NOT_RECEIPT_OWNER`; its district is the warehouse site's), and their own produce (`POST /api/listings/external`). Own produce is catalog produce only (its catalog unit, quantity, price per unit, district, a description and 1 to 3 photos from `POST /api/photos`). Their listing waits as `pending` until an admin approves it (`POST /api/listings/:id/approve`) or turns it down with a reason (`…/reject`); only staff and the seller see it until then. The details are kept off the ledger with their fingerprint on it (`listing_details`).

`GET /api/listings` gives open listings by default, filtered by `source` (warehouse, seller), `status` (pending and rejected for staff only), produce or district, and searched by words of the produce or by the seller (`q`); `mine=true` gives a seller every listing of their own. A buyer offers on all or part of what is left at their own price (`POST /api/listings/:id/offers`). Offers on any listing are decided by its seller (`…/offers/:id/approve`, `…/reject`; anyone else gets `OFFER_DECIDE_NOT_ALLOWED`). An approved offer is a deal: its quantity is held until Accounts confirms the buyer's payment before the deadline (`…/offers/:id/payment`, the reference encrypted with only its hash on the ledger) or an admin cancels it. Once paid, the buyer and the one handing over (the site's operator or the outside seller) each confirm what changed hands (`…/offers/:id/delivery`, with an optional photo); counts that differ from the deal are flagged (`GET /api/offers?discrepancy=true`). Accounts then pays the seller the deal amount less their fee (`GET /api/offers?payoutDue=true`, `POST /api/offers/:id/seller-payout`, the reference again kept as a hash on the ledger), and the deal ends `seller_paid`. Offers are searched by number (`#12`), produce, buyer or seller (`q`). Buyers post what they want (`POST /api/buyer-requests`), each shown with the open listings that match it.

The platform fee is a fixed amount per side, chosen by the deal total from slabs kept on the ledger (`TradeLedger.feeFor`, like a marketplace closing fee): up to ৳5,000 → ৳20, to ৳25,000 → ৳75, to ৳1,00,000 → ৳250, to ৳5,00,000 → ৳750, above → ৳1,500 to start. The buyer pays it on top of every deal, and the seller has the same fee taken from their payout. It is fixed when the offer is approved (`buyerFee`, `sellerFee`, `buyerPays`, `sellerReceives` on each offer). `GET /api/marketplace/fees` shows the slabs to everyone; the super admin changes them (`PUT /api/marketplace/fees`: rising limits, the last without one, at most 20), for offers approved from then on.

A buyer pays for a deal to WeGro's accounts (`GET /api/payment-accounts`), in one or more transfers adding up to what the deal shows as `buyerPays`, sending proof of each (`POST /api/offers/:id/proofs`, multipart: 1 to 3 photos or PDFs, the amount, the date, the method and, for a deposit or cheque, the branch by its routing number on the bank list). The first proof stops the deal's clock on the ledger (`pauseDeal`, signed by the buyer), so it cannot lapse while Accounts checks. Accounts reviews them on the buyer payments queue (`GET /api/deal-proofs`, searched by the buyer) and accepts each with the reference on the bank statement, used once (`POST /api/deal-proofs/:id/accept`), or rejects it with a reason (`.../reject`). With nothing left under review the clock runs on (`resumeDeal`) with the time it had left; when accepted proofs cover `buyerPays` the deal is confirmed on the ledger with their references. `POST /api/offers/:id/payment` stays for a deal paid without any proof in the app. Money accepted for a deal that then ended unpaid is refunded and recorded (`GET /api/deal-proofs?refund=due`, `POST /api/deal-proofs/:id/refund`). The files are encrypted at rest, opened only for the buyer and payment staff. Only the buyer and payment staff get a deal's `paid`, `underReview` and `remaining`.

Buyers and sellers never learn who the other is, before or after payment, so that every deal goes through the platform. The API sends a seller's `id` and `name` only to WeGro's office and the seller themselves; a buyer's only to the office, the buyer, and the warehouse operators handing goods over. To anyone else they are `null`, and searching by a person's name, number or NID works only for those who may know them. Listing descriptions and delivery notes refuse phone numbers, email addresses, links and messaging apps (`CONTACT_DETAILS_NOT_ALLOWED`). WeGro arranges every handover: warehouse deals go through the site, and for the rest admins are told when a deal is paid (`deal.arrange-handover`).

### Notifications

Every ledger event this backend sends notifies everyone connected with it: whoever must act next ("action"), and the people the record belongs to ("outcome"). For example, a seller when a receipt is issued to them, the seller when an offer is made on their listing, the seller side and the buyer of a deal at each step, the site's operators when a sold receipt is to be handed over, and an inspector given a site or taken off one. The person who did it is left out (they know); they are found by the transaction's sending key. The super admin is told only of what they alone act on (staff registrations and staff detail changes) plus system alerts, which go to the super admin and admins. Reminders of deadlines come from a job. Each person reads their own: `GET /api/notifications` (newest first, `before=` for older, `unread=true`), `GET …/unread-count` for the bell, `POST …/:id/read` and `…/read-all`.

### Dashboard

`GET /api/dashboard` (super admin, admins, Accounts, auditors) gives, in one call: the queues the caller's role acts on (super admin and auditors see every queue: registrations, bank details, open sites without a quality inspector, outside sellers' listings to approve, buyer payment proofs, deals awaiting payment, deliveries that do not match, payouts due, pay-ins to record and to approve, withdrawals to pay and to confirm) with counts, urgent counts and the 5 waiting longest; all-time figures (sales delivered, fees earned, seller payouts, receipts in store, people by role); and 12-month trends (sales delivered, seller payouts, receipts issued). Each waiting item carries `params`, its values by queue (money in taka), so the app words it in the reader's language; `title` and `detail` are the same in English. Figures and trends are worked out at most once a minute.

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
| `EXPIRY_SWEEP_MS`, `REMINDER_SWEEP_MS`, `WATCHDOG_*` | How often the background jobs run |
| `THROTTLE_LIMIT`, `AUTH_THROTTLE_LIMIT` | Requests a minute per address, overall (100) and for sign-in, codes and password changes (10). See [Rate limits and compression](#rate-limits-and-compression) |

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

This loads made-up people (staff, sellers, buyers, warehouse operators and a quality inspector), opens two warehouses (the inspector covering both), defines four standard products at them (one paused), takes each deposit in through both steps (operator and inspector), with two depositors' crop sharing a lot, and takes each depositing seller's crop through one story: stored, re-checked, sold and paid out, part sold, and listed with offers waiting. Two other sellers list their own produce (one approved with an offer on it, one waiting for an admin) and a buyer posts a request. On the cash side it adds two payment accounts (one holding balances), three pay-ins (credited, recorded and waiting for approval, and just sent), two withdrawals (one paid out and confirmed, one waiting) and a morning reconciliation that matches. Everything goes through the real services. It runs only on the local chain, and it refuses to run a second time; reset first.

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
| Deal expiries | `EXPIRY_SWEEP_MS` (1 minute) | Releases deals left unpaid past their ledger deadline, clearing any backlog in one run |
| Reminders | `REMINDER_SWEEP_MS` (5 minutes) | Deal payment deadlines and expiring storage |
| Indexer watchdog | `WATCHDOG_INTERVAL_MS` (5 minutes) | Tells admins when the copy falls more than `WATCHDOG_LAG_BLOCKS` behind, the node is unreachable, or passes keep failing |

The super admin, admins and auditors see each job's state and recent runs at `GET /api/jobs` and `GET /api/jobs/:name/runs`; the super admin can run one at once with `POST /api/jobs/:name/run`.

### Checking records against the ledger

- `GET /api/audit/verify/:type/:id` recomputes one record's fingerprint from the database (and its photos from disk) and compares it with the ledger.
- `POST /api/audit/sweeps` checks every record in the background. `GET /api/audit/sweeps/:id/findings` lists those that differ.
- `GET /api/audit/history/:type/:id` gives a record's full ledger history with who sent each transaction.
- `GET /api/audit/events` lists ledger activity newest first (staff), filtered to one kind of record (`type`) or one record by its number or id (`q`, of any kind when no type is given); each event lists the records it names.
- `GET /api/audit/log` lists every write request: who, which route (`route` finds that route or any under it), the outcome. Entries cannot be changed or deleted, and a request the client abandoned is logged as `aborted`.

### Rate limits and compression

Each address may send `THROTTLE_LIMIT` requests a minute (100 by default), and `AUTH_THROTTLE_LIMIT` (10) to the routes that take a password or a code: sign-in, demo sign-in, password change and reset, email codes. Renewing a session (`POST /api/auth/refresh`) is not among them: a refresh token is a 256-bit secret, not something to guess, and every app load and renewal calls it. In Bangladesh many phones reach the internet through one carrier address, so before going live, put the app behind a proxy that passes the real client address (and set Express's `trust proxy`), and choose limits for the traffic expected.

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

The merged report leaves out code generated from the contracts, the migrations, and the branches TypeScript invents for decorator metadata (`typeof X === "function" ? X : Object` for each imported parameter type). Last measured (3 Dec 2026): 944 tests (641 unit, 17 HTTP pipeline, 286 chain); 100% of lines and functions, 99.4% of statements, 92.9% of branches. Every function (and with it every command-line script) runs under some test.

Chain tests run one file at a time. Each run starts its own Hardhat node on port 8546, deploys the contracts there (deployment id `chain-tests`) and stops the node at the end, so the tests never move your local chain's clock or compete with your running backend for its keys. Each file works in its own throwaway database schema, which it drops at the end, and indexes only the blocks it creates. Your own data is never touched. The full chain suite takes about ten minutes. Port 8546 must be free; a node left by a killed run is stopped at the next start.

The chain suite fails if code sends a second query on a database connection that is still busy with one, such as two queries at once inside a transaction. pg only warns about this today, and its next major version will make it an error.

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
