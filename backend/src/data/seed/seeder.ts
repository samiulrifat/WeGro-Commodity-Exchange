import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ContractsRegistry } from '../../blockchain/contracts.registry';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { bdDate } from '../../common/time/bd-dates';
import type { AuthUser } from '../../modules/auth/auth-user';
import { BankAccountsService } from '../../modules/bank-accounts/bank-accounts.service';
import { poishaToTaka, takaToPoisha } from '../../blockchain/utils/money';
import { PaymentAccountsService } from '../../modules/payment-accounts/payment-accounts.service';
import { User } from '../../modules/users/entities/user.entity';
import { QualityChecksService } from '../../modules/warehouse/quality-checks.service';
import { WarehouseService } from '../../modules/warehouse/warehouse.service';
import { ReceiptPurpose } from '../../modules/warehouse/warehouse.enums';
import {
  ProductStatus,
  QualityMeasure,
} from '../../modules/products/product.enums';
import { MarketService } from '../../modules/orders/market.service';
import { OrdersService } from '../../modules/orders/orders.service';
import { PAYMENT_DAYS } from '../../modules/orders/orders.enums';
import { TradePaymentsService } from '../../modules/orders/trade-payments.service';
import { TradeProofsService } from '../../modules/orders/trade-proofs.service';
import { PaymentMethod } from '../../modules/payment-proofs/payment-proof.enums';
import { PayoutsService } from '../../modules/payouts/payouts.service';
import { ProductsService } from '../../modules/products/products.service';
import { ReleasesService } from '../../modules/releases/releases.service';
import { BankListService } from '../../modules/bank-list/bank-list.service';
import { LendersService } from '../../modules/lenders/lenders.service';
import { WEGRO_LENDER_ID } from '../../modules/lenders/entities/lender.entity';
import { LoansService } from '../../modules/loans/loans.service';
import { SettlementsService } from '../../modules/loans/settlements.service';
import { ParticipantsService } from '../../modules/participants/participants.service';
import { Role } from '../../modules/users/roles';
import { ImportRecord } from '../entities/import-record.entity';
import { type Credential, Importer } from '../import/importer';
import {
  buildDataset,
  type Dataset,
  type DatasetDeposit,
  SAMPLE_BANK,
} from './dataset';
import {
  addDays,
  type HistoryProduct,
  planHistory,
  seededRandom,
} from './history-plan';

/** Sample sizes: how many times the showcase is repeated. */
export const SEED_SIZES = { showcase: 1, large: 5 } as const;

const DAY_MS = 86_400_000;
const MARKER = { kind: 'seed', externalId: 'sample-data' } as const;

/** The two sample warehouses. */
const SITES = [
  {
    name: 'Bogura Central Store',
    districtCode: 'BOGURA',
    address: 'Shibganj Road, Bogura',
    lotCount: 60,
  },
  {
    name: 'Rangpur Grain Store',
    districtCode: 'RANGPUR',
    address: 'Station Road, Rangpur',
    lotCount: 30,
  },
] as const;

export interface SeedSummary {
  people: number;
  /** The market's past: how many days were entered and the trades made. */
  /** The market's past: its trades, and how many of them were never paid. */
  history: { days: number; trades: number; unpaid: number };
  receipts: number;
  products: number;
  stories: Record<string, number>;
  /** Every sample person's one-time password: the only way to sign in as them. */
  credentials: Credential[];
}

/**
 * Kg of each sample product one warehouse unit holds, as the inspector sets
 * it at the QC: paddy is bulky (one 50 kg bag a unit), grain denser. Every
 * sample weight is whole units of it.
 */
const UNIT_KG: Record<string, number> = {
  'MAIZE-BOG': 100,
  'PADDY-BRRI28-BOG': 50,
  'WHEAT-RNG': 100,
  'TURMERIC-RNG': 50,
};

/** Each sample product's opening price, taka a kg: about the market's. */
const OPENING_PRICES: Record<string, string> = {
  'MAIZE-BOG': '30.00',
  'PADDY-BRRI28-BOG': '32.00',
  'WHEAT-RNG': '45.00',
  'TURMERIC-RNG': '180.00',
};

/** How each traded product's price moved in the past (opening prices above). */
const HISTORY: Array<Omit<HistoryProduct, 'open'>> = [
  {
    code: 'MAIZE-BOG',
    tick: 10n,
    limitBps: 1000,
    swingBps: 120,
    driftBps: 4,
    busiest: 3,
  },
  {
    code: 'PADDY-BRRI28-BOG',
    tick: 10n,
    limitBps: 1000,
    swingBps: 80,
    driftBps: 2,
    busiest: 2,
  },
  {
    code: 'WHEAT-RNG',
    tick: 5n,
    limitBps: 750,
    swingBps: 100,
    driftBps: -2,
    busiest: 2,
  },
];

/**
 * The farmers' crop: the first harvests the day before trading starts
 * (day -1), and two more brought in later. Farmer by index, site by index.
 */
const HARVESTS: Array<{
  day: number;
  farmer: number;
  productCode: string;
  produceCode: string;
  quantity: number;
  site: 0 | 1;
}> = [
  {
    day: -1,
    farmer: 0,
    productCode: 'MAIZE-BOG',
    produceCode: 'MAIZE',
    quantity: 6000,
    site: 0,
  },
  {
    day: -1,
    farmer: 1,
    productCode: 'MAIZE-BOG',
    produceCode: 'MAIZE',
    quantity: 4000,
    site: 0,
  },
  {
    day: -1,
    farmer: 2,
    productCode: 'PADDY-BRRI28-BOG',
    produceCode: 'PADDY',
    quantity: 6000,
    site: 0,
  },
  {
    day: -1,
    farmer: 1,
    productCode: 'PADDY-BRRI28-BOG',
    produceCode: 'PADDY',
    quantity: 3000,
    site: 0,
  },
  {
    day: -1,
    farmer: 3,
    productCode: 'WHEAT-RNG',
    produceCode: 'WHEAT',
    quantity: 5000,
    site: 1,
  },
  {
    day: -1,
    farmer: 0,
    productCode: 'WHEAT-RNG',
    produceCode: 'WHEAT',
    quantity: 3000,
    site: 1,
  },
  {
    day: 30,
    farmer: 2,
    productCode: 'MAIZE-BOG',
    produceCode: 'MAIZE',
    quantity: 3000,
    site: 0,
  },
  {
    day: 60,
    farmer: 3,
    productCode: 'PADDY-BRRI28-BOG',
    produceCode: 'PADDY',
    quantity: 3000,
    site: 0,
  },
];
/** Days on which a trader collects some of what they bought. */
const COLLECTION_DAYS = [20, 45, 70];
const MINUTE_MS = 60_000;
/** Every this many trades in the market's past, one is never paid. */
const UNPAID_EVERY = 25;
/** Accounts pays a seller out this many days after the buyer's payment. */
const PAYOUT_LAG_DAYS = 2;
/** Every this many payouts, an Other Cost comes off first. */
const COST_EVERY = 8;

/** A 1×1 PNG: the photo of a deposit slip the sample proofs carry. */
const SLIP = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** What the sample intakes measured: within each product's limits. */
const READINGS: Record<
  string,
  Array<{ measure: QualityMeasure; value: string }>
> = {
  'MAIZE-BOG': [
    { measure: QualityMeasure.MOISTURE, value: '13.2' },
    { measure: QualityMeasure.FOREIGN_MATTER, value: '0.6' },
    { measure: QualityMeasure.BROKEN_GRAINS, value: '2.1' },
    { measure: QualityMeasure.AFLATOXIN, value: '8' },
  ],
  'PADDY-BRRI28-BOG': [
    { measure: QualityMeasure.MOISTURE, value: '13.5' },
    { measure: QualityMeasure.FOREIGN_MATTER, value: '0.8' },
    { measure: QualityMeasure.OTHER_VARIETIES, value: '3.0' },
  ],
  'WHEAT-RNG': [
    { measure: QualityMeasure.MOISTURE, value: '12.0' },
    { measure: QualityMeasure.DAMAGED_GRAINS, value: '1.4' },
  ],
};

/**
 * Builds the sample world through the real services, so every record is on
 * the ledger exactly as if people had used the app: the people go in
 * through the importer, two warehouses and the exchange's bank accounts
 * open, then each seller's deposit is taken through its story (held,
 * re-checked, traded, part sold, orders waiting) and money moves in and
 * out. Deterministic; refuses to run twice on the same data.
 */
export class Seeder {
  private readonly ds: DataSource;
  private ids = new Map<string, string>();
  private sites: string[] = [];
  private refCount = 0;
  /** The sample partner bank's lender id. */
  private bankId = '';
  private payoutCount = 0;
  /**
   * In every payment reference: the ledger keeps used references for good,
   * so a reseed onto the same contracts must not repeat them.
   */
  private readonly tag = randomBytes(3).toString('hex').toUpperCase();

  /** The first receipt of each story, for the work left at the sites. */
  private readonly storyReceipts = new Map<DatasetDeposit['story'], string>();

  /** The latest block's time, seconds: the past is entered after it. */
  private lastBlock = 0;

  constructor(
    private readonly app: INestApplicationContext,
    private readonly opts: {
      scale: number;
      log: (m: string) => void;
      /**
       * Days of trading to enter before today's stories, moving the
       * ledger's clock forward a day at a time (0: none). The clock must
       * start that many days and one in the past to end at today.
       */
      historyDays?: number;
    },
  ) {
    this.ds = app.get(DataSource);
  }

  private get<T>(cls: new (...args: never[]) => T): T {
    return this.app.get(cls, { strict: false });
  }

  async run(): Promise<SeedSummary> {
    const records = this.ds.getRepository(ImportRecord);
    if (await records.existsBy(MARKER)) {
      throw new Error(
        'Sample data is already loaded; reset first (npm run data:reset)',
      );
    }
    const data = buildDataset(this.opts.scale);
    let credentials: Credential[] = [];

    // 1. People through the importer.
    const folder = mkdtempSync(join(tmpdir(), 'exchange-seed-'));
    try {
      for (const [file, text] of Object.entries(data.files)) {
        writeFileSync(join(folder, file), text);
      }
      const importer = new Importer(this.app, { folder });
      const problems = await importer.validate();
      if (problems.length) {
        throw new Error(
          `Sample data failed validation: ${problems
            .slice(0, 5)
            .map((p) => `${p.file}:${p.line} ${p.message}`)
            .join('; ')}`,
        );
      }
      this.opts.log('Importing people...');
      const applied = await importer.apply();
      credentials = applied.credentials;
      const failed = applied.outcomes.filter((o) => o.result === 'failed');
      if (failed.length) {
        throw new Error(
          `Import failed: ${failed
            .slice(0, 5)
            .map((f) => `${f.id}: ${f.message}`)
            .join('; ')}`,
        );
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    this.ids = new Map(
      (await records.find({ where: { kind: 'person' } })).map((r) => [
        r.externalId,
        r.internalId,
      ]),
    );

    // The partner bank, with its staff member.
    credentials.push(await this.addLender(data));

    // 2. The warehouses, each with its operator, and the inspector at both;
    // the standard products traded there; the exchange's bank accounts.
    await this.openSites(data);
    const products = await this.defineProducts(data);
    await this.openAccounts(data);

    // 3. The market's past, day by day; then the clock is brought to now.
    const days = this.opts.historyDays ?? 0;
    const { trades, unpaid } = days
      ? await this.history(data, days)
      : { trades: 0, unpaid: 0 };

    // 4. Each deposit through its story.
    const summary: SeedSummary = {
      people: Object.values(data.people).flat().length,
      history: { days, trades, unpaid },
      receipts: data.deposits.length,
      products,
      stories: {},
      credentials,
    };
    for (const deposit of data.deposits) {
      this.opts.log(`Story ${deposit.story}: ${deposit.sellerId}`);
      await this.story(data, deposit);
      summary.stories[deposit.story] =
        (summary.stories[deposit.story] ?? 0) + 1;
    }
    await this.siteWork(data);
    await records.insert({
      ...MARKER,
      internalId: String(data.deposits.length),
    });
    return summary;
  }

  // --- Stories -------------------------------------------------------------------

  private async story(data: Dataset, d: DatasetDeposit): Promise<void> {
    // The stored crop's term ends soon: its re-check is due.
    const receipt = await this.deposit(
      data,
      d,
      d.story === 'stored' ? 10 : 180,
    );
    if (!this.storyReceipts.has(d.story))
      this.storyReceipts.set(d.story, receipt);
    const seller = await this.as(d.sellerId);
    const orders = this.get(OrdersService);
    const endsOn = this.day(await this.today(), 20);
    const ask = (quantity: number, minQuantity: number, price: string) =>
      orders.placeAsk(seller, {
        receiptId: receipt,
        quantity,
        minQuantity,
        price,
        endsOn,
      });
    const bid = async (quantity: number, price: string) =>
      orders.placeBid(await this.as(d.buyerId!), {
        productCode: d.productCode,
        quantity,
        price,
        endsOn,
      });
    const releases = this.get(ReleasesService);
    // At the market's last price (the opening price before any trade).
    const last = await this.lastPrice(d.productCode);
    const at = (taka: number) => poishaToTaka(last + BigInt(taka * 100));
    const price = at(0);
    switch (d.story) {
      case 'stored':
        // A tonne asked for, to be collected by someone the seller names.
        await releases.request(seller, {
          receiptId: receipt,
          quantity: 1000,
          collector: { name: 'Abdul Karim', phone: '01712345678' },
        });
        return;
      case 'rechecked': {
        // The operator re-checks the crop; the inspector confirms it.
        const today = await this.today();
        const warehouse = this.get(WarehouseService);
        await warehouse.extend(await this.operator(data, d.site), receipt, {
          checkedOn: today,
          newExpiresOn: this.day(today, 270),
          readings: READINGS[d.productCode],
          notes: 'Dry and free of pests',
        } as never);
        await warehouse.confirmRecheck(
          await this.as(data.people.inspector[0]),
          receipt,
        );
        // 400 kg collected at the gate with the code the seller was sent.
        const asked = await releases.request(seller, {
          receiptId: receipt,
          quantity: 400,
        });
        await releases.handOver(await this.operator(data, d.site), asked.id, {
          quantity: 400,
          code: asked.code!,
          notes: 'Pickup van, 8 bags, weighbridge slip 1187',
        });
        return;
      }
      case 'traded':
        // A tonne asked at the last price and bought whole; the buyer paid
        // WeGro and Accounts confirmed it.
        await ask(1000, 1000, price);
        await this.pay(data, (await bid(1000, price)).id);
        return;
      case 'part-sold':
        // Two tonnes asked; a bid takes 800 kg, the rest waits. The 800 kg
        // wait for the buyer's payment: they paid half and sent proof, which
        // Accounts has still to check, so the trade's clock stands still.
        await ask(2000, 500, price);
        {
          const placed = await bid(800, price);
          const [id] = await this.tradesOf([placed.id]);
          await this.sendProof(id!, await this.today());
        }
        {
          // Half a tonne of the rest asked for; the site disputes it.
          const asked = await releases.request(seller, {
            receiptId: receipt,
            quantity: 500,
          });
          await releases.dispute(
            await this.operator(data, d.site),
            asked.id,
            'The collector came with a different name from the request',
          );
        }
        return;
      case 'open-orders':
        // An ask a taka above the last price and a bid a taka below: no trade.
        await ask(1700, 100, at(1));
        await bid(500, at(-1));
        return;
    }
  }

  // --- The market's past ---------------------------------------------------------

  /**
   * `days` days of trading, from tomorrow by the ledger's clock: the
   * farmers' crop comes in today, and each day's planned trades are made
   * at their times (a farmer's or trader's receipt asked for, a trader's
   * bid meeting it, Accounts confirming the buyer paid), with now and then a
   * trader collecting crop. Every UNPAID_EVERY-th trade, before the last
   * PAYMENT_DAYS days, is never paid: once the clock is brought up to real
   * time, those go back to their sellers. Each day ends with Accounts
   * paying sellers out for trades paid PAYOUT_LAG_DAYS before, now and then
   * less an Other Cost; the last days' stay to pay, one with a cost already.
   * Returns the trades made, and how many were never paid.
   */
  private async history(
    data: Dataset,
    days: number,
  ): Promise<{ trades: number; unpaid: number }> {
    const farmers = data.people.farmer;
    const traders = data.people.trader;
    const pick = seededRandom(20261208);
    const first = this.day(await this.today(), 1);
    this.lastBlock = (await this.provider().getBlock('latest'))!.timestamp;
    // 10:00 Dhaka time (UTC+6) on day `day`, plus `minute`.
    const time = (day: number, minute: number) =>
      Date.parse(`${addDays(first, day)}T04:00:00Z`) + minute * MINUTE_MS;

    this.opts.log(`The market's past: ${days} days from ${first}`);
    for (const id of [...farmers, ...traders]) await this.bankDetails(data, id);
    for (const h of HARVESTS.filter((x) => x.day < 0)) {
      await this.harvest(data, farmers[h.farmer]!, h);
    }

    const plan = planHistory(
      first,
      days,
      HISTORY.map((p) => ({
        ...p,
        open: takaToPoisha(OPENING_PRICES[p.code]!),
      })),
    );
    const orders = this.get(OrdersService);
    const holders = [...farmers, ...traders].map((x) => this.id(x));
    const unpaid: string[] = [];
    let made = 0;
    for (let day = 0; day < days; day++) {
      for (const h of HARVESTS.filter((x) => x.day === day)) {
        await this.moveTo(time(day, -30));
        await this.harvest(data, farmers[h.farmer]!, h);
      }
      for (const t of plan.filter((x) => x.day === day)) {
        await this.moveTo(time(day, t.minute));
        const from = await this.holding(
          t.productCode,
          t.quantity,
          holders,
          pick,
        );
        if (!from) continue;
        const quantity = Math.min(
          t.quantity,
          Math.floor(from.quantity / 100) * 100,
        );
        const price = poishaToTaka(t.price);
        const others = traders.filter((x) => this.id(x) !== from.ownerId);
        const buyer = others[Math.floor(pick() * others.length)]!;
        const endsOn = this.day(addDays(first, day), 1);
        await orders.placeAsk(await this.asId(from.ownerId), {
          receiptId: from.id,
          quantity,
          minQuantity: quantity,
          price,
          endsOn,
        });
        const placed = await orders.placeBid(await this.as(buyer), {
          productCode: t.productCode,
          quantity,
          price,
          endsOn,
        });
        made++;
        if (made % UNPAID_EVERY === 0 && day < days - PAYMENT_DAYS - 1) {
          unpaid.push(placed.id);
          // The first never paid in full: half was paid and accepted, so
          // once it lapses that half is owed back to the buyer.
          if (unpaid.length === 1) {
            const [id] = await this.tradesOf([placed.id]);
            const proof = await this.sendProof(id!, this.day(first, day));
            await this.get(TradeProofsService).accept(
              await this.accountant(data),
              proof,
              this.ref('PROOF'),
            );
          }
        } else await this.pay(data, placed.id);
      }
      if (COLLECTION_DAYS.includes(day)) {
        await this.moveTo(time(day, 430));
        await this.collect(data, traders, COLLECTION_DAYS.indexOf(day));
      }
      await this.moveTo(time(day, 440));
      await this.payOut(data, time(day - PAYOUT_LAG_DAYS + 1, -240));
    }
    // Today, by the wall clock (never back: a clock ahead stays). Trades
    // never paid are past their deadline: the crop goes back.
    await this.moveTo(Date.now());
    const payments = this.get(TradePaymentsService);
    for (const id of await this.tradesOf(unpaid)) {
      await this.get(ReceiptApplier).apply(await payments.expire(id));
    }
    // One seller still to be paid already has a cost waiting to come off.
    const [due]: Array<{ id: number }> = await this.ds.query(
      `SELECT id FROM trades WHERE status = 'paid' AND paid_out_at IS NULL
        ORDER BY paid_at, id LIMIT 1`,
    );
    if (due) {
      await this.get(PayoutsService).addCost(
        await this.accountant(data),
        due.id,
        {
          description: 'Bags replaced at the warehouse',
          amount: '350.00',
        },
      );
    }
    this.opts.log(`The market's past: ${made} trades`);
    return { trades: made, unpaid: unpaid.length };
  }

  /** A farmer's crop taken in through both steps, as the stories' are. */
  private harvest(
    data: Dataset,
    farmer: string,
    h: (typeof HARVESTS)[number],
  ): Promise<string> {
    return this.deposit(data, {
      story: 'stored',
      sellerId: farmer,
      productCode: h.productCode,
      produceCode: h.produceCode,
      quantity: h.quantity,
      site: h.site,
    });
  }

  /**
   * One of the larger receipts of the product among `owners`, chosen at
   * random: what an ask is made from. Null when none has 100 kg free.
   */
  private async holding(
    productCode: string,
    wanted: number,
    owners: string[],
    pick: () => number,
  ): Promise<{ id: string; ownerId: string; quantity: number } | null> {
    const rows: Array<{ id: string; ownerId: string; quantity: string }> =
      // What is not held for a sale waiting for payment.
      await this.ds.query(
        `SELECT * FROM (
           SELECT r.id, r.owner_id AS "ownerId",
                  r.quantity - COALESCE((SELECT SUM(t.quantity) FROM trades t
                     WHERE t.receipt_id = r.id AND t.status = 'awaiting_payment'), 0) AS quantity
             FROM warehouse_receipts r
            WHERE r.product_code = $1 AND r.status = 'issued'
              AND r.purpose = 'for_sale' AND r.owner_id::text = ANY($2::text[])) f
          WHERE quantity >= 100
          ORDER BY (quantity >= $3) DESC, quantity DESC, id LIMIT 4`,
        [productCode, owners, wanted],
      );
    if (!rows.length) return null;
    const row = rows[Math.floor(pick() * rows.length)]!;
    return { ...row, quantity: Number(row.quantity) };
  }

  /**
   * A trader collects 300 kg of their largest receipt at its site: the
   * `turn`-th trader, or the next one holding that much free. Receipt ids
   * are random, so which receipts the past sells varies from run to run;
   * trying each trader in turn keeps the collection happening.
   */
  private async collect(data: Dataset, traders: string[], turn: number) {
    let trader = '';
    let rows: Array<{ id: string; siteId: string }> = [];
    for (let i = 0; i < traders.length && !rows.length; i++) {
      trader = traders[(turn + i) % traders.length]!;
      rows = await this.ds.query(
        `SELECT id, site_id AS "siteId" FROM warehouse_receipts r
          WHERE owner_id = $1 AND status = 'issued' AND purpose = 'for_sale'
            AND quantity - COALESCE((SELECT SUM(t.quantity) FROM trades t
                  WHERE t.receipt_id = r.id AND t.status = 'awaiting_payment'), 0) >= 300
          ORDER BY quantity DESC, id LIMIT 1`,
        [this.id(trader)],
      );
    }
    if (!rows.length) return;
    const releases = this.get(ReleasesService);
    const asked = await releases.request(await this.as(trader), {
      receiptId: rows[0]!.id,
      quantity: 300,
    });
    const site = this.sites.indexOf(rows[0]!.siteId) as 0 | 1;
    await releases.handOver(await this.operator(data, site), asked.id, {
      quantity: 300,
      code: asked.code!,
      notes: 'Collected by truck',
    });
  }

  /** The trades a bid made (by its id), waiting for payment. */
  private async tradesOf(bidIds: string[]): Promise<number[]> {
    const rows: Array<{ id: number }> = await this.ds.query(
      `SELECT id FROM trades WHERE bid_id = ANY($1::uuid[])
          AND status = 'awaiting_payment' ORDER BY id`,
      [bidIds],
    );
    return rows.map((r) => r.id);
  }

  /** The buyer paid WeGro for what their bid bought, and Accounts confirms it. */
  private async pay(data: Dataset, bidId: string): Promise<void> {
    const accounts = await this.accountant(data);
    const payments = this.get(TradePaymentsService);
    for (const id of await this.tradesOf([bidId])) {
      await payments.confirm(accounts, id, this.ref('TRADE'));
    }
  }

  /**
   * Accounts pays sellers out, into their verified bank accounts, for the
   * trades paid before `before` (ms): every COST_EVERY-th less an Other Cost.
   */
  private async payOut(data: Dataset, before: number): Promise<void> {
    const rows: Array<{ id: number }> = await this.ds.query(
      `SELECT id FROM trades WHERE status = 'paid' AND paid_out_at IS NULL
          AND paid_at < $1 ORDER BY paid_at, id`,
      [new Date(before)],
    );
    const accounts = await this.accountant(data);
    const payouts = this.get(PayoutsService);
    for (const { id } of rows) {
      if (++this.payoutCount % COST_EVERY === 0) {
        await payouts.addCost(accounts, id, {
          description: 'Transport from the farm to the warehouse',
          amount: '500.00',
        });
      }
      await payouts.pay(accounts, id, this.ref('PAYOUT'));
    }
  }

  /**
   * The trade's buyer paid half into WeGro's buyers' account and sent a
   * photo of the slip, under review: returns the proof's id.
   */
  private async sendProof(tradeId: number, on: string): Promise<string> {
    const [t]: Array<{ buyer_id: string; total: string }> = await this.ds.query(
      'SELECT buyer_id, total FROM trades WHERE id = $1',
      [tradeId],
    );
    const [account]: Array<{ id: string }> = await this.ds.query(
      `SELECT id FROM payment_accounts WHERE holds_balances AND active
        ORDER BY sort_order, id LIMIT 1`,
    );
    const proof = await this.get(TradeProofsService).submit(
      await this.asId(t!.buyer_id),
      tradeId,
      {
        paymentAccountId: account!.id,
        amount: poishaToTaka(BigInt(t!.total) / 2n),
        transferredOn: on,
        method: PaymentMethod.CASH,
        note: 'Paid in cash at the bank counter',
      },
      [SLIP],
    );
    return proof.id;
  }

  /** The ledger's market price: its last paid trade's, else the opening price. */
  private async lastPrice(code: string): Promise<bigint> {
    const rows: Array<{ price: string }> = await this.ds.query(
      `SELECT price FROM trades WHERE product_code = $1 AND status = 'paid'
        ORDER BY paid_at DESC, id DESC LIMIT 1`,
      [code],
    );
    return rows.length
      ? BigInt(rows[0]!.price)
      : takaToPoisha(OPENING_PRICES[code]!);
  }

  /**
   * Moves the ledger's clock to `ms` (one second past the latest block if
   * that is later: a clock never goes back) by mining a block then.
   */
  private async moveTo(ms: number): Promise<void> {
    const at = Math.max(Math.floor(ms / 1000), this.lastBlock + 1);
    const provider = this.provider();
    const latest = (await provider.getBlock('latest'))!.timestamp;
    if (latest >= at) {
      this.lastBlock = latest;
      return;
    }
    await provider.send('evm_setNextBlockTimestamp', [at]);
    await provider.send('evm_mine', []);
    this.lastBlock = at;
    this.get(ChainClock).forget();
  }

  private provider() {
    return this.get(ContractsRegistry).provider;
  }

  // --- Steps ---------------------------------------------------------------------

  private async openSites(data: Dataset) {
    const warehouse = this.get(WarehouseService);
    const admin = await this.admin(data);
    for (const [i, site] of SITES.entries()) {
      const id = (
        await warehouse.createSite(admin, {
          ...site,
          storageType: 'warehouse',
        } as never)
      ).id;
      await warehouse.assignOperator(
        admin,
        this.id(data.people.warehouse[i]),
        id,
      );
      await warehouse.setInspector(
        admin,
        id,
        this.id(data.people.inspector[0]),
        true,
      );
      this.sites.push(id);
    }
  }

  /**
   * Standard products at the two warehouses, one of them paused. Each is on
   * the ledger as its first version of terms (the paused one, its second),
   * with an opening price for its order book.
   */
  private async defineProducts(data: Dataset): Promise<number> {
    const products = this.get(ProductsService);
    const admin = await this.admin(data);
    const [bogura, rangpur] = this.sites;
    const kg = { priceUnitCode: 'KG', priceUnitSize: 1 };
    const limit = (measure: QualityMeasure, max: string) => ({ measure, max });
    const list = [
      {
        code: 'MAIZE-BOG',
        name: 'Maize, Bogura',
        nameBn: 'ভুট্টা, বগুড়া',
        produceCode: 'MAIZE',
        qualityLimits: [
          limit(QualityMeasure.MOISTURE, '14.0'),
          limit(QualityMeasure.FOREIGN_MATTER, '1.0'),
          limit(QualityMeasure.BROKEN_GRAINS, '3.0'),
          limit(QualityMeasure.AFLATOXIN, '20'),
        ],
        tick: '0.10',
        priceLimitPercent: '10',
        siteId: bogura,
      },
      {
        code: 'PADDY-BRRI28-BOG',
        name: 'Paddy BRRI-28, Bogura',
        nameBn: 'ধান ব্রি-২৮, বগুড়া',
        produceCode: 'PADDY',
        variety: 'BRRI-28',
        varietyBn: 'ব্রি-২৮',
        qualityLimits: [
          limit(QualityMeasure.MOISTURE, '14.0'),
          limit(QualityMeasure.FOREIGN_MATTER, '1.0'),
          limit(QualityMeasure.OTHER_VARIETIES, '5.0'),
        ],
        tick: '0.10',
        priceLimitPercent: '10',
        siteId: bogura,
      },
      {
        code: 'WHEAT-RNG',
        name: 'Wheat, Rangpur',
        nameBn: 'গম, রংপুর',
        produceCode: 'WHEAT',
        qualityLimits: [
          limit(QualityMeasure.MOISTURE, '12.5'),
          limit(QualityMeasure.DAMAGED_GRAINS, '2.0'),
        ],
        tick: '0.05',
        priceLimitPercent: '7.5',
        siteId: rangpur,
      },
      {
        code: 'TURMERIC-RNG',
        name: 'Dried Turmeric, Rangpur',
        nameBn: 'শুকনো হলুদ, রংপুর',
        produceCode: 'TURMERIC',
        qualityLimits: [
          limit(QualityMeasure.MOISTURE, '10.0'),
          limit(QualityMeasure.FOREIGN_MATTER, '0.5'),
        ],
        tick: '0.50',
        priceLimitPercent: '10',
        siteId: rangpur,
      },
    ];
    for (const p of list) {
      await products.create(admin, { ...kg, ...p } as never);
    }
    // Each takes orders once it has an opening price (taka a kg).
    const market = this.get(MarketService);
    for (const [code, price] of Object.entries(OPENING_PRICES)) {
      await market.setOpeningPrice(admin, code, price);
    }
    // Not trading for now: a paused product.
    await products.setStatus(admin, 'TURMERIC-RNG', ProductStatus.PAUSED);
    return list.length;
  }

  /**
   * Work left waiting at the sites, so the operators' and the inspector's
   * dashboards have some: a QC for the operator to take in, and a re-check
   * for the inspector to confirm (the stored story's receipt, ending in ten
   * days, waits for the operator to re-check it).
   */
  private async siteWork(data: Dataset): Promise<void> {
    const stored = data.deposits.find((d) => d.story === 'stored');
    const open = data.deposits.find((d) => d.story === 'open-orders');
    if (stored) {
      // The same seller brings half a tonne more: checked, not yet taken in.
      await this.deposit(data, { ...stored, quantity: 500 }, 180, false);
      // And 300 kg taken in, waiting for them to choose what it is for.
      await this.deposit(data, { ...stored, quantity: 300 }, 180, true, null);
    }
    // Crop pledged: one seller's for a new loan, another's to settle a
    // WeGro loan with.
    const loans: Array<[DatasetDeposit | undefined, ReceiptPurpose]> = [
      [
        data.deposits.find((d) => d.story === 'rechecked'),
        ReceiptPurpose.NEW_LOAN,
      ],
      [
        data.deposits.find((d) => d.story === 'part-sold'),
        ReceiptPurpose.LOAN_SETTLEMENT,
      ],
    ];
    const pledged: string[] = [];
    for (const [d, purpose] of loans) {
      if (d)
        pledged.push(
          await this.deposit(data, { ...d, quantity: 600 }, 180, true, purpose),
        );
    }
    const loansService = this.get(LoansService);
    const rechecked = loans[0][0];
    if (rechecked) {
      // Its New Loan crop: an application waiting for the partner bank.
      await loansService.apply(await this.as(rechecked.sellerId), {
        receiptId: pledged[0],
        lenderId: this.bankId,
        amount: '15000',
        termMonths: 6,
        note: 'For seed and fertiliser',
      });
    }
    if (stored) {
      // And a WeGro loan, running for three months: Operations recorded it,
      // CRM recommended all that was asked, Accounts disbursed it.
      const receiptId = await this.deposit(
        data,
        { ...stored, quantity: 400 },
        180,
        true,
        ReceiptPurpose.NEW_LOAN,
      );
      const loan = await loansService.apply(await this.as(stored.sellerId), {
        receiptId,
        lenderId: WEGRO_LENDER_ID,
        amount: '10000',
        termMonths: 3,
      });
      await loansService.record(
        await this.as(data.people.operations[0]),
        loan.id,
        'Receipt and seller checked',
      );
      await loansService.recommend(await this.as(data.people.crm[0]), loan.id, {
        amount: '10000',
        ratePercent: '9',
        dueDate: this.day(await this.today(), 90),
      });
      await loansService.disburse(
        await this.as(data.people.accounts[0]),
        loan.id,
        `SEED-LOAN-${randomBytes(4).toString('hex').toUpperCase()}`,
      );
    }
    const settling = loans[1][0];
    if (settling) {
      // Another of theirs already settled: Output offered the opening
      // price, the seller accepted, Output confirmed. WeGro took the whole
      // units its loan and commission needed; the rest is For Sale again,
      // and what the units were worth beyond them waits for Accounts.
      const receiptId = await this.deposit(
        data,
        { ...settling, quantity: 500 },
        180,
        true,
        ReceiptPurpose.LOAN_SETTLEMENT,
      );
      const price = OPENING_PRICES[settling.productCode]!;
      const settlements = this.get(SettlementsService);
      const output = await this.as(data.people.output[0]);
      const offered = await settlements.offer(output, {
        receiptId,
        loanReference: `SEED-WG-${randomBytes(4).toString('hex').toUpperCase()}`,
        amountOwed: poishaToTaka(takaToPoisha(price) * 350n),
        pricePerKg: price,
      });
      await settlements.accept(await this.as(settling.sellerId), offered.id);
      await settlements.confirm(output, offered.id);
    }
    if (open) {
      const today = await this.today();
      await this.get(WarehouseService).extend(
        await this.operator(data, open.site),
        this.storyReceipts.get('open-orders')!,
        {
          checkedOn: today,
          newExpiresOn: this.day(today, 270),
          readings: READINGS[open.productCode],
          notes: 'Moisture steady; bags restacked',
        } as never,
      );
    }
  }

  /**
   * The seller brings the crop in: the inspector checks it, with a reading
   * for each of the product's limits, and issues its QC; the site's operator
   * takes it in against the QC (unless `takeIn` is false: the QC waits for
   * them). The receipt is valid for `days`; the seller then chooses what the
   * crop is for (`purpose`, For Sale unless said; null leaves it unchosen).
   * Returns the receipt's id, or the QC's when it waits.
   */
  private async deposit(
    data: Dataset,
    d: DatasetDeposit,
    days = 180,
    takeIn = true,
    purpose: ReceiptPurpose | null = ReceiptPurpose.FOR_SALE,
  ): Promise<string> {
    const today = await this.today();
    const qc = await this.get(QualityChecksService).issue(
      await this.as(data.people.inspector[0]),
      {
        siteId: this.sites[d.site],
        sellerId: this.id(d.sellerId),
        productCode: d.productCode,
        readings: READINGS[d.productCode],
        quantity: d.quantity,
        unitKg: UNIT_KG[d.productCode] ?? 100,
        checkedOn: today,
        bagCount: Math.ceil(d.quantity / 50),
      } as never,
    );
    if (!takeIn) return qc.id;
    const receipt = await this.get(WarehouseService).issue(
      await this.operator(data, d.site),
      {
        qualityCheckId: qc.id,
        intakeDate: today,
        expiresOn: this.day(today, days),
      },
    );
    this.refCount++;
    if (purpose) {
      await this.get(WarehouseService).choosePurpose(
        await this.as(d.sellerId),
        receipt.id,
        purpose,
      );
    }
    return receipt.id;
  }

  /** A trader's bank details, verified by an admin: where their money goes. */
  private async bankDetails(data: Dataset, external: string) {
    const bank = this.get(BankAccountsService);
    const trader = await this.as(external);
    await bank.submit(trader, trader.id, {
      holderName: 'Account holder',
      // 13 digits derived from the trader's id: stable and distinct.
      accountNumber: BigInt(`0x${trader.id.replace(/-/g, '').slice(0, 12)}`)
        .toString()
        .padStart(13, '0')
        .slice(-13),
      // Sonali Bank, Bogra Bazar branch (on the bank list).
      routingNumber: '200100405',
    });
    await bank.verify(await this.admin(data), trader.id);
  }

  // --- Helpers -------------------------------------------------------------------

  /** The Accounts person who keeps the exchange's payment accounts. */
  private accountant(data: Dataset): Promise<AuthUser> {
    return this.as(data.people.accounts[0]!);
  }

  /** Two of the exchange's payment accounts. */
  private async openAccounts(data: Dataset) {
    const recorder = await this.accountant(data);
    const accounts = this.get(PaymentAccountsService);
    const account = (holdsBalances: boolean, accountNumber: string) =>
      accounts.create(recorder!, {
        routingNumber: '200100405',
        accountName: holdsBalances
          ? 'WEGRO EXCHANGE TRADERS ACCOUNT'
          : 'WEGRO TECHNOLOGIES LTD',
        accountNumber,
        holdsBalances,
      });
    await account(
      false,
      `10421120${this.tag.slice(0, 8).replace(/\D/g, '7').padEnd(8, '7')}`,
    );
    await account(
      true,
      `20421120${this.tag.slice(0, 8).replace(/\D/g, '3').padEnd(8, '3')}`,
    );
  }

  private ref(kind: string): string {
    return `SEED-${kind}-${this.tag}-${String(++this.refCount).padStart(5, '0')}`;
  }

  /**
   * The sample partner bank, added by the super admin from the bank list,
   * and its staff member registered there.
   */
  private async addLender(data: Dataset): Promise<Credential> {
    const operator = await this.asId(
      (
        await this.ds
          .getRepository(User)
          .findOneByOrFail({ role: Role.SUPER_ADMIN })
      ).id,
    );
    await this.get(BankListService).loadBundled();
    const bankId = (this.bankId = await this.get(LendersService).ensureBank(
      operator,
      SAMPLE_BANK.bankCode,
      SAMPLE_BANK.nameBn,
    ));
    const [id, role, fullName, phone, nid, dateOfBirth, district, address] =
      data.lenderStaff;
    const participants = this.get(ParticipantsService);
    const res = await participants.register(
      operator,
      {
        role: role as Role.LENDER,
        fullName,
        phone,
        nid,
        dateOfBirth,
        district,
        address,
        lenderId: bankId,
      },
      { text: false },
    );
    await participants.verify(operator, res.participant.id, true);
    return {
      id,
      role,
      fullName,
      phone,
      temporaryPassword: res.temporaryPassword,
    };
  }

  private id(external: string): string {
    const id = this.ids.get(external);
    if (!id) throw new Error(`${external} was not imported`);
    return id;
  }

  private as(external: string): Promise<AuthUser> {
    return this.asId(this.id(external));
  }

  private async asId(id: string): Promise<AuthUser> {
    const u = await this.ds.getRepository(User).findOneByOrFail({ id });
    return {
      id: u.id,
      role: u.role,
      status: u.status,
      chainState: u.chainState,
      keyIndex: u.keyIndex,
      mustChangePassword: false,
    };
  }

  private admin(data: Dataset) {
    return this.as(data.people.admin[0]);
  }

  private operator(data: Dataset, site: 0 | 1) {
    return this.as(data.people.warehouse[site]);
  }

  private async today(): Promise<string> {
    return bdDate(await this.get(ChainClock).now());
  }

  private day(from: string, offset: number): string {
    return new Date(Date.parse(`${from}T00:00:00Z`) + offset * DAY_MS)
      .toISOString()
      .slice(0, 10);
  }
}
