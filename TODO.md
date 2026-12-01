# Build plan

What is left to build, in order. [PLAN.md](PLAN.md) says what the exchange is and why. This file says what to do next.

**How to work through it**
- One item at a time, only when the user says go. Tick it off when done.
- An item is done when its contracts, backend and frontend all work together, with tests at the floors (100% lines, 90% branches), English and Bengali text, Title Case labels, a search box on every new list, and sample data where it shows.
- After a contract change: `npm run contracts:sync` in `backend`. After a backend change the frontend uses: `npm run api:generate`.
- Items marked **Ask first** need the user's answer before building.
- The user commits. At the end of each item, write them the commit message.

**Decisions adopted (2026-11-28)**, from PLAN.md section 6: spot trading only; buyers and sellers trade directly (no trading members); storable crops and spices only; the warehouse is part of the product; separate from WeGro's platform. The licence question stays open but doesn't block building.

## Phase 0: Cut the copy free of projects

Goal: it builds, runs and passes its tests, with the marketplace working as in WeGro, minus projects.

- [x] 1. **WarehouseReceipt:** remove the ProjectLedger dependency, `projectId`, `openReceipts`, `buyBackPrice`, `buyBackIncome` and the buy-back handover (`offerHandover`, `acceptHandover`, `cancelHandover`, `PendingHandover`). `issueReceipt` takes the depositor's participant id instead of a project (a verified farmer for now; item 17 widens it). Tests updated. *Done 2026-11-28: also removed the `WEGRO` owner, `pendingTo` and `isBoughtBack`; the perishable check moved to the backend (item 5).*
- [x] 2. **TradeLedger:** remove the ProjectLedger dependency, the listing's `projectId`, `saleIncome`, `openTrades`, `listProduce` (perishables straight from a project) and the `_activeProject`/`_projectOf` lookups. Tests updated. *Done 2026-11-28: also removed WeGro's own listings (`WEGRO`) and `NotExternal`. With no project settlement to pay farmers, every deal now charges the seller fee too and Accounts records the seller's payout on every delivered deal (PLAN.md: fees on both sides). A listing without a receipt is always an external seller's.*
- [x] 3. **ConsentRegistry** only shares farmers' track records with banks. *User decided 2026-11-28: remove it*, with its tests, backend binding and anything that only used it. *Done 2026-11-28: contract, test, deployment line, bindings, its 9 ledger errors, the bank, track-record and consent audit types, 10 notification kinds and the expiring-permission reminder, 5 error codes, the bank officer's open-work check, and their wording and links in the app. AccessGuarded's unused `onlyAdmin` went too. All 123 contract tests pass at 100% lines.*
- [x] 4. **Deployment:** `ignition/modules/Platform.ts` deploys only the kept contracts and links TradeLedger to WarehouseReceipt. Contract tests at 100% lines. *Done 2026-11-28: deploys AccessRegistry, WarehouseReceipt and TradeLedger; the `reservationTtl` and `saleTtl` parameters went with their contracts, `dealTtl` stays. Checked by deploying to an in-memory chain; build and typecheck pass.*
- [x] 5. **Backend modules:** take the left-out modules out of `app.module.ts`; cut trade, warehouse, audit, dashboard, jobs (project schedules) and bank accounts (farmers' payouts) free of them. Move the payment-proof code that deal proofs share with project bookings into a shared place. Issuing a receipt checks in the backend that the produce isn't perishable (the contract no longer can). Regenerate the contract bindings. Leftovers seen: `app.module.ts` still imports the track-record module; once vouchers go, nothing uses the history search's `…Ids` array match; the receipt reminder still handles WeGro-owned receipts. *Done 2026-11-28: projects, settlement, vouchers, insurance, field records and track records are out. A shared `PeopleNames` replaced the projects' name lookups. Deal proofs and photos have their own modules (`payment-proofs`, `photos`). A receipt is issued to a verified farmer for a non-perishable product. A receipt listing takes its district from its warehouse site. The dashboard keeps 8 queues, with marketplace figures and trends. All three leftovers are gone.*
- [x] 6. **Backend leftovers:** remove the catalog's input types, field-record types and weather events, plus the error codes, notification kinds, enums and settings that only served the left-out parts. *Done 2026-11-28: the catalog is units and produce types only. 139 error codes and 52 notification kinds went, and the ledger error map and audit event titles now cover only the 3 contracts. Unused helpers (person ids, month arithmetic, CSV file names) went too.*
- [x] 7. **Database:** replace the 38 old migrations with one fresh migration and run it on `commodity_exchange_db`. *Done 2026-11-28: `1792620000000-Exchange.ts`, with the hand-written key sequence, case-insensitive name indexes, event-argument index, append-only audit trigger and seeded catalog (5 units, 17 produce types). A drift check after running it found no changes.*
- [x] 8. **Data tools:** sample data without projects (sellers, buyers, warehouses, receipts, listings, deals); the importer without project files; `data:reset` works. *Done 2026-11-28: the importer reads `units.csv`, `produce-types.csv` and `people.csv` (`--accounts-phone` went). The sample data has 2 warehouses and one deposit per farmer through 5 stories (stored, rechecked, sold and paid out, part sold, open offers), plus outside sellers and a buyer request, all through the real services. Checked by the data and data-reset chain suites; the full `dev:reset` run is item 11.*
- [x] 9. **Backend tests:** unit, chain and e2e tests pass at the floors (`npm run test:all:cov`). *Done 2026-11-28: 583 unit, 17 e2e and 255 chain tests pass; lines 100%, functions 100%, statements 99.31%, branches 92.5%. The chain suites now build on a shared `test/support/market.ts` (site, receipt, listing, offer, deal, payment). A new `payments` suite covers WeGro's payment accounts, payees' bank details and the bank list. It found that the pending bank-details queue documented `ownerRole` without `seller`; the backend is fixed, and the frontend client picks it up in item 10.*
- [x] 10. **Frontend:** remove the left-out routes, menu entries, offline-drafts code and text (English and Bengali), including the track-records menus and the `trackRecords` text. Cut the marketplace, warehouse and dashboard pages free of the projects helpers, moving the shared parts (proof dialog, payments queue) into `components`. Regenerate the API client and route tree. Typecheck, lint and tests at the floors. *Done 2026-11-29: the API client was regenerated (the project, voucher, insurance, settlement, track-record and payment-proof areas went; Photos came in). Menus cover only the remaining areas; roles with no work yet see the produce list until item 12. The handovers page, the catalog's three removed lists, offline drafts, fresh-produce listing and WeGro-owned receipts are gone. The shared payment parts moved to `src/components/payments`, and WeGro's payment accounts page now lives at `/marketplace/payment-accounts`. The dashboard shows the new queues, figures and trends. Every deal now shows the seller fee and ends with the seller's payout. Receipt intake finds the farmer by phone, which needed a new backend lookup (`GET /api/warehouse-receipts/depositor`) because operators cannot list people. English and Bengali text was trimmed to match (about 1,700 lines each), along with the glossary and review sheet. Type check, lint and format are clean. `npm run test:all:cov` (2026-11-30): 492 unit tests and all 64 browser tests pass (the 28 speed checks run only under `e2e:speed`); lines, statements and functions 100%, branches 94.6%.*
- [x] 11. **Running it:** `npm run dev:reset` starts a working system with the sample data. The e2e tests pass. Update the contracts, backend and frontend READMEs. *Done 2026-11-29: `npm run dev:reset` starts a working system with the sample data (20 people, 5 receipts). The backend's unit, HTTP and chain tests pass at the floors (859 tests, 100% lines), and the browser stories pass against it. The root, contracts, backend and frontend READMEs describe the exchange as it now is.*

## Phase 1: People and roles

- [x] 12. **Exchange roles.** **Ask first:** keep buyer, seller, warehouse operator, accounts, admin, auditor and super admin; remove investor, farmer, field officer, supplier, insurer, bank and operations, or keep some of them? This changes AccessRegistry and Roles. Sign-up offers buyer and/or seller on one account. (The bank role's only menu, "Farmers" who allowed their bank, lost its purpose with ConsentRegistry.) *Done 2026-11-30: the user kept PLAN's seven roles and chose that the seller decides offers. The ledger holds six roles (admin, accounts, auditor, warehouse, buyer, seller) plus the super admin; field officers and their farmer assignments are gone. Receipts are issued only to a verified seller (`NotASeller`, `SELLER_NOT_FOUND`), only the owning seller lists a receipt, and the seller approves or rejects offers on every listing of theirs. Migration `ExchangeRoles` drops `users.field_officer_id` and `listings.farmer_id`. Admins register sellers, buyers and operators; sign-up offers buyer and/or seller; only sellers are payees. The app lost the field-officer pages, the officer picker and hand-over, and the offers queue on the dashboard; sellers got a Receipts menu and a List a Receipt button. Sample data deposits by sellers. Contracts: 113 tests, 100%. Backend `test:all:cov`: 582 unit, 17 e2e and 244 chain tests; lines 100%, statements 99.34%, functions 100%, branches 92.45%. Frontend `test:all:cov`: 491 unit and 36 browser tests; lines, statements and functions 100%, branches 94.61%.*
- [x] 13. **Quality inspector role:** a new staff role, created by the super admin and assigned to warehouses, that confirms intakes and re-checks. Ledger, backend, menu and dashboard. *Done 2026-12-01: `INSPECTOR_ROLE` is a staff role the super admin registers; it is not an office role, so the super admin never acts as an inspector. Admins assign inspectors to sites on the ledger (`setInspector`, `InspectorAssigned`), many to many: only a verified inspector, only on an open site, and taking one off works on any site. The backend keeps assignments in `warehouse_inspectors` (migration `Inspectors`) and serves `PUT`/`DELETE /api/warehouse-sites/:id/inspectors/:inspectorId` (`INSPECTOR_INVALID`). Each site lists its inspectors. An inspector sees only the sites they cover and the receipts there. Revoking access shows the sites they still inspect, they are told when assigned or taken off, and admins get a dashboard queue of open sites without an inspector. The app has the inspector's menu (receipts and My Sites), Add Inspector and Remove on the sites page, registration by the super admin, and English and Bengali text. Sample data has one inspector covering both warehouses, plus a demo inspector. Confirming intakes and re-checks is left to items 16 and 18. Contracts: 117 tests, 100%. Backend `test:all:cov`: 587 unit, 17 e2e and 247 chain tests; lines 100%, statements 99.33%, functions 100%, branches 92.61%. Frontend: 495 unit and 40 browser tests (one phone sweep stalled on a blank page and passed on re-run); lines, statements and functions 100%, branches 94.63%.*

## Phase 2: Standard products

- [ ] 14. **Product terms in the catalog:** crop and variety, quality limits (each measure with its limit), lot size and unit, price unit, tick, warehouse, daily price limit (%), active or paused. Admin screens with search. Quality stays a separate product, never a grade.
- [ ] 15. **Product terms on the ledger:** the terms the contracts enforce (lot size, tick, warehouse, price limit, active) registered on the ledger by an admin. Changing them never changes orders already placed.

## Phase 3: Warehouse receipts for the exchange

- [ ] 16. **Deposit with two people:** the operator records the intake against the product's quality limits, and an inspector confirms it. Only then is the receipt issued to the depositor, in whole lots. Crop that fails is refused or recorded as a product it does meet.
- [ ] 17. **The holder controls the receipt:** the owner acts for themselves (no field officer, no admin acting for them). A receipt bought on the exchange can be sold again. Receipts split by lots.
- [ ] 18. **Storage terms:** the operator re-checks, the inspector confirms, and the term is extended. A receipt past its term can't be traded; its holder is reminded beforehand.
- [ ] 19. **Screens:** "My Receipts" for holders; intake, inspection and re-check queues for warehouse staff; the public receipt check never shows the owner.

## Phase 4: Cash accounts

- [ ] 20. **Cash ledger:** a contract holding each trader's balance in poisha, with available and locked amounts. Every credit and debit needs two different Accounts people. Payment references are stored only as fingerprints.
- [ ] 21. **Paying in:** the trader transfers to an exchange bank account and uploads proof (reusing payment proofs). One Accounts person records it against the statement, a second approves, and the balance goes up. Refused proofs carry a reason.
- [ ] 22. **Taking money out:** the trader asks for a withdrawal to their verified bank account, and the amount is locked at once. One Accounts person pays and records the reference, a second confirms, and the balance goes down. A refusal unlocks it.
- [ ] 23. **Daily reconciliation:** Accounts records the bank balance; the total of all ledger balances must match it. Auditors see each day's result, and admins are alerted to a mismatch.
- [ ] 24. **Screens:** balance and statement for traders; pay-in and withdrawal queues for Accounts; notifications at each step.

## Phase 5: Order book and settlement

- [ ] 25. **Orders on the ledger:** a bid locks its money plus the buyer's fee; an ask locks its receipt lots. Limit orders only, in whole lots, on the tick, within the day's price limit, with an end date. Cancelling unlocks what is left.
- [ ] 26. **Matching:** best price, then earliest order; the trade is at the waiting order's price; partial fills; an account's orders never match each other; a limit on matches per transaction so one order can't run out of gas.
- [ ] 27. **Settlement in the same transaction:** money to the seller less the seller's fee, both fees to the exchange, and the sold lots split off into a receipt owned by the buyer. The fee slabs are reused per trade on both sides.
- [ ] 28. **Backend:** an orders module (place, cancel, my orders, my trades, order book depth), the indexer copying order and trade events, and a job ending expired orders. The API never shows a counterparty: trades show the exchange.
- [ ] 29. **Screens:** the order book per product, a buy or sell form, my orders, my trades, and notifications for filled, part-filled and expired orders.
- [ ] 30. **Retire the old marketplace:** listings, offers, admin-approved deals, buyer requests and deal payments, across contracts, backend, frontend and tables. **Ask first**, since this removes forms and ledger parameters.

## Phase 6: Collection

- [ ] 31. **Release:** the holder asks to collect some or all lots. The operator hands the crop over and records it; the holder (or someone they name) confirms. Only when both have confirmed do those lots close on the ledger. A disputed collection goes to an admin.
- [ ] 32. **Screens:** a collection request for holders, a release queue for operators, and notifications.

## Phase 7: Public price board

- [ ] 33. **Price data:** for each product, the last price, change from the previous close, day high and low, volume, best bid and ask, order book depth, and daily open, high, low, close and volume, all from trades on the ledger. Public endpoints with no sign-in, rate-limited. The previous close also sets the next day's price limit.
- [ ] 34. **Price page:** open without signing in, in WeGro's look, with a price history chart.

## Phase 8: Market surveillance

- [ ] 35. **Rules:** a trade far from the recent price; two accounts that keep trading with each other; a sudden price move; one account holding most of a product's receipts or orders. Thresholds set by an admin.
- [ ] 36. **Alerts:** sent to auditors, with a queue where each alert is reviewed and closed with a note. Alerts only flag; they never block.

## Phase 9: Ready to launch

- [ ] 37. **Sample data:** a believable market with products, warehouses, sellers, buyers, deposits, orders, trades and price history.
- [ ] 38. **Dashboards** for each role.
- [ ] 39. **End-to-end stories:** deposit, trade, collect; pay in, withdraw; with accessibility and Bengali checks.
- [ ] 40. **Bengali review:** new words (bid, ask, lot, tick, order book) added to the glossary.
- [ ] 41. **Load test:** a throwaway setup ramped until it breaks; report where answers pass 2 s, where errors start and what gives first.
- [ ] 42. **Docs:** READMEs, PLAN.md and the platform report brought up to date.
