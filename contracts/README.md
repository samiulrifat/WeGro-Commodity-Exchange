# Contracts

The ledger behind the commodity exchange: three Solidity contracts that hold every business fact the backend records (who is registered in which role, warehouse sites and receipts, and the marketplace's listings, offers, deals, payments, deliveries and payouts). Personal details, notes and photos never go on-chain, only their fingerprints. No real money or cryptocurrency moves; amounts are taka in poisha.

- Solidity 0.8.34, compiled for the `paris` EVM so the same bytecode also runs on a Besu network
- Hardhat 3 with Ignition for deployment; tests are Solidity (Foundry-style `.t.sol`)
- OpenZeppelin for access control

## The contracts

| Contract | Holds |
|---|---|
| `AccessRegistry` | People: role, status (pending, verified, rejected), account and details fingerprint; field officers of farmers |
| `WarehouseReceipt` | Warehouse sites and their operators, and one-of-a-kind receipts for stored produce, issued to the verified farmer who deposited it (`issueReceipt` refuses anyone else: `NotAFarmer`). Which produce may be stored (not perishables) is checked by the backend |
| `TradeLedger` | Marketplace listings (a farmer's receipt, listed by their field officer, or an outside seller's own produce), offers, deals (whose clock stops while a payment proof is reviewed: `pauseDeal` by the buyer or Accounts, `resumeDeal` by Accounts), buyer payment and delivery, the seller's payout, buyer requests. Every deal carries the platform fee on both sides, by its total, from slabs the super admin sets |

`AccessGuarded` is the base each contract uses to check roles through `AccessRegistry`. `Roles` lists the thirteen roles: investor, farmer, field officer, admin, accounts, operations, warehouse, bank, supplier, buyer, seller, insurer and auditor (which of them the exchange keeps is [TODO item 12](../TODO.md)). The deploying account holds the super admin role and registers staff. Admins register every other role; field officers register farmers only (who are then assigned to them). Investors, buyers and sellers who sign up in the app are registered and verified at once by the platform's key (`selfRegisterParticipant`). Rejecting a verified participant revokes their role (access revoked); verifying again restores it. `farmerCountOf` counts each field officer's farmers, and an officer who still has any cannot be rejected: the super admin or an admin first moves them with `reassignFarmers` (at most `MAX_REASSIGN`, 200, per call; each farmer must be with the officer they move from).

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

`ignition/modules/Platform.ts` deploys the three contracts in order (`AccessRegistry`, `WarehouseReceipt`, `TradeLedger`), passing each the addresses it depends on, and links `TradeLedger` to `WarehouseReceipt`, which it uses to lock, sell and collect receipts.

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
