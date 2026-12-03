# Contracts

The ledger behind the commodity exchange: five Solidity contracts that hold every business fact the backend records (who is registered in which role, standard products, warehouse sites and receipts, each trader's money held by the exchange, and the marketplace's listings, offers, deals, payments, deliveries and payouts). Personal details, notes and photos never go on-chain, only their fingerprints. No real money or cryptocurrency moves; amounts are taka in poisha.

- Solidity 0.8.34, compiled for the `paris` EVM so the same bytecode also runs on a Besu network
- Hardhat 3 with Ignition for deployment; tests are Solidity (Foundry-style `.t.sol`)
- OpenZeppelin for access control

## The contracts

| Contract | Holds |
|---|---|
| `AccessRegistry` | People: role, status (pending, verified, rejected), account and details fingerprint |
| `WarehouseReceipt` | Warehouse sites, their operators and the quality inspectors assigned to them (`setInspector`: many to many, only a verified inspector, only on an open site; taking one off works on any site), and one-of-a-kind receipts for stored crop, always in whole units of 100 kg (`NotWholeUnits`). Issuing takes two people: an operator of the site records the intake of a standard product kept there for a verified seller (`recordIntake`; anyone else: `NotASeller`; a product of another site: `ProductNotAtSite`), and a quality inspector of that site confirms it, which issues the receipt (`confirmIntake`), or rejects it with a reason's fingerprint (`rejectIntake`). Extending a term takes two people too: `recordRecheck` by an operator, then `confirmRecheck` or `rejectRecheck` by an inspector, one waiting per receipt. A linked contract (the coming order book) moves whole units of an issued, unexpired receipt to another verified buyer or seller as a new receipt they can trade again or collect (`transferPart`). Whether the crop meets its product's quality limits is checked by the backend |
| `ProductRegistry` | Standard products: what each one is (crop, warehouse site, a fingerprint of its quality limits and names; fixed once registered) and its trading terms (lot size, price unit, tick in poisha, daily price limit in basis points, active or paused). `registerProduct` (admin) needs a registered, open site; every `setTerms` makes a new version, pausing and resuming included, and `termsAt` reads any earlier version so an order keeps the terms it was placed under. Refuses terms that change nothing (`TermsUnchanged`) or do not fit together (`InvalidTerms`: a lot not a whole number of price units, a zero tick, a limit of 0 or above 100%) |
| `CashLedger` | Each trader's money held by the exchange, in poisha: `available` (to spend or take out) and `locked` (asked to be taken out; later, held for orders), with `total`, everyone's balances added up, which the exchange's balance bank accounts must hold. Money moves only with two different Accounts people (`SamePerson` otherwise). A pay-in is recorded against the bank statement (`recordDeposit`) and credited when a second person approves it (`approveDeposit`), or rejected with a reason's fingerprint (`rejectDeposit`). A trader asks to take money out (`requestWithdrawal`, which locks it; `InsufficientBalance` beyond what is available) and may cancel until it is paid; Accounts refuses it (`refuseWithdrawal`, unlocked) or pays and records it (`recordPayout`), and a second person confirms the payout (`confirmPayout`, the money leaves) or sends it back to be paid again (`returnPayout`). Bank and payment references are kept only as fingerprints, each used once (`RefAlreadyUsed`) |
| `TradeLedger` | Marketplace listings (a seller's receipt, listed by that seller, or a seller's own produce), offers decided by the listing's seller, deals (whose clock stops while a payment proof is reviewed: `pauseDeal` by the buyer or Accounts, `resumeDeal` by Accounts), buyer payment and delivery, the seller's payout, buyer requests. Every deal carries the platform fee on both sides, by its total, from slabs the super admin sets |

`AccessGuarded` is the base each contract uses to check roles through `AccessRegistry`. `Roles` lists the seven roles held on the ledger: admin, accounts, auditor and inspector (staff), warehouse, buyer and seller; the super admin is the deploying account. The super admin holds the powers of the office roles (admin, accounts, auditor), never the inspector's, so a check always needs a second person. The super admin registers staff; admins register everyone else. Buyers and sellers who sign up in the app are registered and verified at once by the platform's key (`selfRegisterParticipant`, for those two roles only). Rejecting a verified participant revokes their role (access revoked); verifying again restores it.

## Commands

```bash
npm install
npx hardhat build                       # compile, and write TypeScript bindings to types/
npx hardhat test                        # every test
npx hardhat test solidity --coverage    # with line and statement coverage (currently 100%)
npx hardhat node                        # a local chain on http://127.0.0.1:8545 (chain id 31337)
npx hardhat ignition deploy ignition/modules/Platform.ts --network localhost
```

Add `--reset` to the deploy command to deploy again on a node that already has a deployment.

## Deployment

`ignition/modules/Platform.ts` deploys the five contracts in order (`AccessRegistry`, `WarehouseReceipt`, `TradeLedger`, `ProductRegistry`, `CashLedger`), passing each the addresses it depends on, links `TradeLedger` to `WarehouseReceipt`, which it uses to lock, sell and collect receipts, and gives `WarehouseReceipt` the `ProductRegistry` (`setProductRegistry`, once), which intakes are checked against.

One timeout can be changed as an Ignition parameter:

| Parameter | Default | Meaning |
|---|---|---|
| `dealTtl` | 7 days | How long an approved deal waits for the buyer's payment (its clock stops while a payment proof is under review) |

The addresses land in `ignition/deployments/chain-31337/`, where the backend reads them (`CONTRACTS_DEPLOYMENT_DIR`). At startup the backend checks that each contract is there and linked, and refuses to run against a mismatched deployment.

Restarting the Hardhat node erases the chain, so deploy again afterwards. The backend's `npm run data:reset` does that, together with resetting the database.

## After changing a contract

```bash
npx hardhat test                                          # here
cd ../backend && npm run contracts:sync                   # rebuild and copy the bindings into the backend
cd ../contracts && npx hardhat ignition deploy ignition/modules/Platform.ts --network localhost --reset
```

Then reset the backend's data (`npm run data:reset -- --yes …` in `backend/`), since the old records refer to the old contracts.

## Other networks

The contracts target an EVM chain where blocks are final when mined (Hardhat locally; Besu is the intended private network). `hardhat.config.ts` still contains the `sepolia` network from the Hardhat template, and `.env.example` holds its two settings; the platform does not use it.
