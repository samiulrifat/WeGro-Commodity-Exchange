# Contracts

The ledger behind the commodity exchange: five Solidity contracts that hold every business fact the backend records (who is registered in which role, standard products, warehouse sites and receipts, each trader's money held by the exchange, and the order book with its orders and trades). Personal details, notes and payment proofs never go on-chain, only their fingerprints. No real money or cryptocurrency moves; amounts are taka in poisha.

- Solidity 0.8.34, compiled for the `paris` EVM so the same bytecode also runs on a Besu network
- Hardhat 3 with Ignition for deployment; tests are Solidity (Foundry-style `.t.sol`)
- OpenZeppelin for access control

## The contracts

| Contract | Holds |
|---|---|
| `AccessRegistry` | People: role, status (pending, verified, rejected), account and details fingerprint |
| `WarehouseReceipt` | Warehouse sites, their operators and the quality inspectors assigned to them (`setInspector`: many to many, only a verified inspector, only on an open site; taking one off works on any site), and one-of-a-kind receipts for stored crop, always in whole units of 100 kg (`NotWholeUnits`). Issuing takes two people: an operator of the site records the intake of a standard product kept there for a verified seller (`recordIntake`; anyone else: `NotASeller`; a product of another site: `ProductNotAtSite`), and a quality inspector of that site confirms it, which issues the receipt (`confirmIntake`), or rejects it with a reason's fingerprint (`rejectIntake`). Extending a term takes two people too: `recordRecheck` by an operator, then `confirmRecheck` or `rejectRecheck` by an inspector, one waiting per receipt. A linked contract (the order book) holds whole units of an issued, unexpired receipt for a sell order (`lockUnits`, `unlockUnits`, `lockedQuantity`) and moves them to the buyer as a new receipt they can trade again or collect (`transferLocked`; `transferPart` for units not held). Collecting takes two people as well: the holder asks for whole units of what is not held for orders, which are set aside at once (`requestRelease`, one open per receipt, `ReleaseOpen`; `releasingQuantity`), and may take it back (`cancelRelease`); an operator of the site records what was handed over, at most what was asked (`recordHandover`), and the holder confirms it (`confirmRelease`); only then do the kilograms leave the receipt, which is `Collected` at 0. Either side disputes an open release with a reason's fingerprint (`disputeRelease`), and an admin settles it with the kilograms that left, 0 for none (`resolveRelease`). Whether the crop meets its product's quality limits is checked by the backend |
| `ProductRegistry` | Standard products: what each one is (crop, warehouse site, a fingerprint of its quality limits and names; fixed once registered) and its trading terms (lot size, price unit, tick in poisha, daily price limit in basis points, active or paused). `registerProduct` (admin) needs a registered, open site; every `setTerms` makes a new version, pausing and resuming included, and `termsAt` reads any earlier version so an order keeps the terms it was placed under. Refuses terms that change nothing (`TermsUnchanged`) or do not fit together (`InvalidTerms`: a lot not a whole number of price units, a zero tick, a limit of 0 or above 100%) |
| `CashLedger` | Each trader's money held by the exchange, in poisha: `available` (to spend or take out) and `locked` (asked to be taken out; later, held for orders), with `total`, everyone's balances and the trading fees earned (`feesEarned`) added up, which the exchange's balance bank accounts must hold. A linked contract (the order book) locks money for bids and unlocks it (`lockFunds`, `unlockFunds`, by order) and settles each trade (`settleTrade`: the buyer's money to the seller less the seller's fee, both fees to the exchange). Money moves only with two different Accounts people (`SamePerson` otherwise). A pay-in is recorded against the bank statement (`recordDeposit`) and credited when a second person approves it (`approveDeposit`), or rejected with a reason's fingerprint (`rejectDeposit`). A trader asks to take money out (`requestWithdrawal`, which locks it; `InsufficientBalance` beyond what is available) and may cancel until it is paid; Accounts refuses it (`refuseWithdrawal`, unlocked) or pays and records it (`recordPayout`), and a second person confirms the payout (`confirmPayout`, the money leaves) or sends it back to be paid again (`returnPayout`). Bank and payment references are kept only as fingerprints, each used once (`RefAlreadyUsed`) |
| `OrderBook` | One order book per standard product: limit orders only, in whole units of 100 kg, priced in poisha per the product's price unit on its tick and within its daily price limit of the reference price (the last price before today, Dhaka time, or an opening price an admin sets until the product first trades: `setOpeningPrice`, then `AlreadyTraded`). A verified buyer bids (`placeBid`, locking the money plus their fee); a buyer or seller holding a receipt asks (`placeAsk`, locking its kilograms, with the least they sell to any one buyer). Each order ends on a day its owner chose, at most 30 days ahead, and an ask no later than its receipt's term. A new order meets the other side at once, best price first and, at one price, first come; it trades at the waiting order's price and settles in the same transaction. A trader's order that would cross their own is refused (`CrossesOwnOrder`). At most `maxMatches` waiting orders (20; an admin sets 1 to 100) are met per transaction; past that the order emits `MatchingPaused` and `matchMore` carries on. The owner cancels (`cancelOrder`); anyone ends an order past its day (`expireOrder`); a bid that cannot pay a split trade's extra fee, or an owner no longer verified, is stopped (`OrderStopped`). Fees are a fixed amount per side by the trade's total, from slabs the super admin sets (`setFeeSlabs`, at most 20; `feeFor`, `bidCost`): up to ৳5,000 → ৳20, to ৳25,000 → ৳75, to ৳1,00,000 → ৳250, to ৳5,00,000 → ৳750, above → ৳1,500 to start |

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

`ignition/modules/Platform.ts` deploys the five contracts in order (`AccessRegistry`, `WarehouseReceipt`, `ProductRegistry`, `CashLedger`, `OrderBook`), passing each the addresses it depends on. It gives `WarehouseReceipt` the `ProductRegistry` (`setProductRegistry`, once), which intakes are checked against, and links `OrderBook` to `WarehouseReceipt` and `CashLedger` (`setLinkedContract`), which it uses to hold and move receipts' kilograms and traders' money.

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
