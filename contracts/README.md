# Contracts

The ledger behind the commodity exchange: five Solidity contracts that hold every business fact the backend records (who is registered in which role, standard products, warehouse sites, QCs and receipts, the order book with its orders, trades, payments and seller payouts, and the lenders with their loans and settlements). Personal details, notes and payment proofs never go on-chain, only their fingerprints. No real money or cryptocurrency moves; amounts are taka in poisha.

- Solidity 0.8.34, compiled for the `paris` EVM so the same bytecode also runs on a Besu network
- Hardhat 3 with Ignition for deployment; tests are Solidity (Foundry-style `.t.sol`)
- OpenZeppelin for access control

## The contracts

| Contract | Holds |
|---|---|
| `AccessRegistry` | People: role, status (pending, verified, rejected), account and details fingerprint |
| `WarehouseReceipt` | Warehouse sites, their operators and the quality inspectors assigned to them (`setInspector`: many to many, only a verified inspector, only on an open site; taking one off works on any site), QCs, and one-of-a-kind receipts for stored crop, always in whole units of 100 kg (`NotWholeUnits`). Issuing takes two people. An inspector of the site checks crop a verified seller brought and issues a QC for a standard product kept there, with its weight and a fingerprint of the readings (`issueQualityCheck`; anyone else: `NotASeller`; a product of another site: `ProductNotAtSite`). The QC is valid until a set moment and may be withdrawn unused with a reason's fingerprint (`withdrawQualityCheck`). An operator of the QC's site then takes the crop in, which issues the receipt at once for the QC's product and weight (`recordIntake`); one person holds one role, so inspector and operator are always two people. Each receipt has a purpose its holder chooses (`choosePurpose`): Not Chosen when new, For Sale, New Loan or Loan Settlement; loan purposes only for a verified seller, For Sale to a loan purpose only with nothing held (`PartsHeld`). Only For Sale crop is sold or collected. Extending a term takes two people too: `recordRecheck` by an operator, then `confirmRecheck` or `rejectRecheck` by an inspector, one waiting per receipt. Linked contracts work on receipts. The order book holds whole units of an issued, unexpired For Sale receipt for a sell order and for a trade waiting for payment (`lockUnits`, `unlockUnits`), and moves them to the buyer as a new For Sale receipt once paid (`transferLocked`; `transferPart` for units not held). The loan book pledges a New Loan receipt for a loan (`pledge`), lets it go (`releasePledge`, For Sale again when repaid), or hands it all to the lender on default (`seize`). It also takes whole units of a Loan Settlement receipt for WeGro (`takeForSettlement`: all of it moves the receipt; a part splits off, and the rest goes For Sale) or hands it back to choose again (`returnForChoice`). Collecting takes two people as well: the holder asks for whole units of what is not held, which are set aside at once (`requestRelease`, one open per receipt, `ReleaseOpen`) and may take it back (`cancelRelease`); an operator of the site records what was handed over, at most what was asked (`recordHandover`), and the holder confirms it (`confirmRelease`); only then do the kilograms leave the receipt, which is `Collected` at 0. Either side disputes an open release with a reason's fingerprint (`disputeRelease`), and an admin settles it with the kilograms that left, 0 for none (`resolveRelease`). Whether the crop meets its product's quality limits is checked by the backend |
| `ProductRegistry` | Standard products: what each one is (crop, warehouse site, a fingerprint of its quality limits and names; fixed once registered) and its trading terms (lot size, price unit, tick in poisha, daily price limit in basis points, active or paused). `registerProduct` (admin) needs a registered, open site; every `setTerms` makes a new version, pausing and resuming included, and `termsAt` reads any earlier version so an order keeps the terms it was placed under. Refuses terms that change nothing (`TermsUnchanged`) or do not fit together (`InvalidTerms`: a lot not a whole number of price units, a zero tick, a limit of 0 or above 100%) |
| `OrderBook` | One order book per standard product: limit orders only, in whole units of 100 kg, priced in poisha per the product's price unit on its tick and within its daily price limit of the reference price (the last paid price before today, Dhaka time, or an opening price an admin sets until the product first trades: `setOpeningPrice`, then `AlreadyTraded`). A verified buyer bids (`placeBid`; no money is held); a buyer or seller holding a For Sale receipt asks (`placeAsk`, locking its kilograms, with the least they sell to any one buyer). Each order ends on a day its owner chose, at most 30 days ahead, and an ask no later than its receipt's term. A new order meets the other side at once, best price first and, at one price, first come; it trades at the waiting order's price. A trade then waits for the buyer's payment, its kilograms held on the seller's receipt, for `PAYMENT_PERIOD` (5 days). The buyer or Accounts stops the clock while a payment is under review (`pausePaymentClock`), and Accounts restarts it (`resumePaymentClock`, the deadline moving on by the time stopped). Accounts confirms the payment with the reference's fingerprint (`confirmPayment`): the kilograms split off into the buyer's new receipt, and the trade keeps WeGro's commission rate at that moment. Unpaid past the deadline, anyone ends the trade (`expireTrade`) and the kilograms go back to the seller, free to sell. The super admin sets the commission (`setCommissionRate`, in basis points: 100 to start, at most `MAX_COMMISSION_BPS`, 1,000). Accounts records each paid trade's seller payout once, only as fingerprints of its amount and reference (`recordPayout`). References are used once (`RefAlreadyUsed`). A trader's order that would cross their own is refused (`CrossesOwnOrder`). At most `maxMatches` waiting orders (20; an admin sets 1 to 100) are met per transaction; past that the order emits `MatchingPaused` and `matchMore` carries on. The owner cancels (`cancelOrder`); anyone ends an order past its day (`expireOrder`); an order whose owner is no longer verified is stopped (`OrderStopped`) |
| `LoanBook` | Who lends against receipts, and the loans. WeGro is lender #1 from deployment, with no staff: Accounts acts for it. The super admin adds partner banks (`addLender`, `updateLender`, `setLenderActive`) and places each lender staff member at one bank, for good (`placeStaff`). A lender's id can own receipts. A seller applies against a New Loan receipt (`applyForLoan`, pledging it: one application or loan per receipt) and may withdraw while it waits (`withdrawLoan`). The lender's side decides: Accounts for WeGro, a bank's own staff for that bank. They decline with a reason's fingerprint (`declineLoan`) or approve with the amount, yearly rate, due moment and the payment reference's fingerprint (`approveLoan`); the money moves outside the exchange. Marked repaid (`markRepaid`), the receipt is For Sale again; not repaid by the due moment, the lender may take the whole receipt (`claimDefault`). Accounts settles a seller's WeGro loan with a Loan Settlement receipt (`settleWithCrop`: the seller's running WeGro loan here, or zero for one made outside the exchange; the amount owed and a price per kg decide the whole 100 kg units WeGro takes, rounded up, at most all of it, with what is still owed recorded). A loan here that the crop covers is repaid and its receipt For Sale again; one it doesn't cover keeps running (`NotSellersWeGroLoan` for any other loan), or returns the receipt to choose again (`returnSettlement`, with a reason's fingerprint) |

`AccessGuarded` is the base each contract uses to check roles through `AccessRegistry`. `Roles` lists the eight roles held on the ledger: admin, accounts, auditor, inspector and lender (staff), warehouse, buyer and seller; the super admin is the deploying account. The super admin holds the powers of the office roles (admin, accounts, auditor), never the inspector's, so a check always needs a second person. The super admin registers staff; admins register everyone else. Buyers and sellers who sign up in the app are registered and verified at once by the platform's key (`selfRegisterParticipant`, for those two roles only). Rejecting a verified participant revokes their role (access revoked); verifying again restores it.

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

`ignition/modules/Platform.ts` deploys the five contracts in order (`AccessRegistry`, `WarehouseReceipt`, `ProductRegistry`, `OrderBook`, `LoanBook`), passing each the addresses it depends on. It gives `WarehouseReceipt` the `ProductRegistry` (`setProductRegistry`, once), which QCs are checked against, and links `OrderBook` and `LoanBook` to `WarehouseReceipt` (`setLinkedContract`), which they use to hold, pledge and move receipts' kilograms.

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
