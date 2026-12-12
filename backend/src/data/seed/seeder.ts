import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ContractsRegistry } from '../../blockchain/contracts.registry';
import { bdDate } from '../../common/time/bd-dates';
import type { AuthUser } from '../../modules/auth/auth-user';
import { BankAccountsService } from '../../modules/bank-accounts/bank-accounts.service';
import { poishaToTaka, takaToPoisha } from '../../blockchain/utils/money';
import { CashService } from '../../modules/cash/cash.service';
import { ReconciliationService } from '../../modules/cash/reconciliation.service';
import { WithdrawalsService } from '../../modules/cash/withdrawals.service';
import { PaymentAccountsService } from '../../modules/payment-accounts/payment-accounts.service';
import { PaymentMethod } from '../../modules/payment-proofs/payment-proof.enums';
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
import { ProductsService } from '../../modules/products/products.service';
import { ReleasesService } from '../../modules/releases/releases.service';
import { ImportRecord } from '../entities/import-record.entity';
import { type Credential, Importer } from '../import/importer';
import { buildDataset, type Dataset, type DatasetDeposit } from './dataset';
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
  history: { days: number; trades: number };
  receipts: number;
  products: number;
  stories: Record<string, number>;
  /** Every sample person's one-time password: the only way to sign in as them. */
  credentials: Credential[];
}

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
/** Days on which a trader collects some of what they bought, and a farmer takes money out. */
const COLLECTION_DAYS = [20, 45, 70];
const WITHDRAWAL_DAYS = [25, 55, 80];
/** What each trader pays in before trading starts, and tops up with. */
const TRADER_FUNDS = '1000000';
const TOP_UP = '500000';
/** The most a trade's fee can be, poisha: what a buyer keeps spare. */
const FEE_ROOM = 150_000n;
const MINUTE_MS = 60_000;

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
  /** The exchange's account that holds traders' balances. */
  private balances = '';
  private photoCount = 0;
  private refCount = 0;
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

    // 2. The warehouses, each with its operator, and the inspector at both;
    // the standard products traded there; the exchange's bank accounts.
    await this.openSites(data);
    const products = await this.defineProducts(data);
    await this.openAccounts(data);

    // 3. The market's past, day by day; then the clock is brought to now.
    const days = this.opts.historyDays ?? 0;
    const trades = days ? await this.history(data, days) : 0;

    // 4. Each deposit through its story.
    const summary: SeedSummary = {
      people: Object.values(data.people).flat().length,
      history: { days, trades },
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

    // 5. Money paid in and taken out, and the day's count.
    await this.cash(data);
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
    // The buyer pays in enough first; an approved pay-in is their balance.
    const bid = async (quantity: number, price: string, funds: string) => {
      await this.fund(data, d.buyerId!, funds);
      return orders.placeBid(await this.as(d.buyerId!), {
        productCode: d.productCode,
        quantity,
        price,
        endsOn,
      });
    };
    const releases = this.get(ReleasesService);
    // At the market's last price (the opening price before any trade).
    const last = await this.lastPrice(d.productCode);
    const at = (taka: number) => poishaToTaka(last + BigInt(taka * 100));
    const price = at(0);
    const funds = (quantity: number, taka: string) =>
      poishaToTaka(
        ((takaToPoisha(taka) * BigInt(quantity) + FEE_ROOM) / 100_000n + 1n) *
          100_000n,
      );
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
        // A tonne asked at the last price and bought whole.
        await ask(1000, 1000, price);
        await bid(1000, price, funds(1000, price));
        return;
      case 'part-sold':
        // Two tonnes asked; a bid takes 800 kg, the rest waits.
        await ask(2000, 500, price);
        await bid(800, price, funds(800, price));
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
        await bid(500, at(-1), funds(500, at(-1)));
        return;
    }
  }

  // --- The market's past ---------------------------------------------------------

  /**
   * `days` days of trading, from tomorrow by the ledger's clock: the
   * farmers' crop comes in today, the traders pay in, and each day's
   * planned trades are made at their times (a farmer's or trader's receipt
   * asked for, a trader's bid meeting it), with now and then a trader
   * collecting crop and a farmer taking money out. Then the clock is
   * brought up to real time. Returns the trades made.
   */
  private async history(data: Dataset, days: number): Promise<number> {
    const farmers = data.people.farmer;
    const traders = data.people.trader;
    const pick = seededRandom(20261208);
    const first = this.day(await this.today(), 1);
    this.lastBlock = (await this.provider().getBlock('latest'))!.timestamp;
    // 10:00 Dhaka time (UTC+6) on day `day`, plus `minute`.
    const time = (day: number, minute: number) =>
      Date.parse(`${addDays(first, day)}T04:00:00Z`) + minute * MINUTE_MS;

    this.opts.log(`The market's past: ${days} days from ${first}`);
    for (const id of farmers) await this.bankDetails(data, id);
    for (const h of HARVESTS.filter((x) => x.day < 0)) {
      await this.harvest(data, farmers[h.farmer]!, h);
    }
    for (const id of traders) await this.fund(data, id, TRADER_FUNDS);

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
        const buyer = await this.buyer(
          data,
          traders.filter((x) => this.id(x) !== from.ownerId),
          t.price * BigInt(quantity) + FEE_ROOM,
          pick,
        );
        const endsOn = this.day(addDays(first, day), 1);
        await orders.placeAsk(await this.asId(from.ownerId), {
          receiptId: from.id,
          quantity,
          minQuantity: quantity,
          price,
          endsOn,
        });
        await orders.placeBid(await this.as(buyer), {
          productCode: t.productCode,
          quantity,
          price,
          endsOn,
        });
        made++;
      }
      if (COLLECTION_DAYS.includes(day)) {
        await this.moveTo(time(day, 430));
        await this.collect(
          data,
          traders[COLLECTION_DAYS.indexOf(day) % traders.length]!,
        );
      }
      if (WITHDRAWAL_DAYS.includes(day)) {
        await this.moveTo(time(day, 440));
        await this.withdraw(
          data,
          farmers[WITHDRAWAL_DAYS.indexOf(day) % farmers.length]!,
        );
      }
    }
    // Today, by the wall clock (never back: a clock ahead stays).
    await this.moveTo(Date.now());
    this.opts.log(`The market's past: ${made} trades`);
    return made;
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
      await this.ds.query(
        `SELECT id, owner_id AS "ownerId", quantity FROM warehouse_receipts
          WHERE product_code = $1 AND status = 'issued' AND quantity >= 100
            AND purpose = 'for_sale' AND owner_id::text = ANY($2::text[])
          ORDER BY (quantity >= $3) DESC, quantity DESC, id LIMIT 4`,
        [productCode, owners, wanted],
      );
    if (!rows.length) return null;
    const row = rows[Math.floor(pick() * rows.length)]!;
    return { ...row, quantity: Number(row.quantity) };
  }

  /** A trader (of `among`) with `cost` poisha free; one is paid in more if none has. */
  private async buyer(
    data: Dataset,
    among: string[],
    cost: bigint,
    pick: () => number,
  ): Promise<string> {
    const free = await Promise.all(
      among.map(async (x) => ({ x, free: await this.available(x) })),
    );
    const able = free.filter((f) => f.free >= cost);
    if (able.length) return able[Math.floor(pick() * able.length)]!.x;
    const poorest = free.sort((a, b) => (a.free < b.free ? -1 : 1))[0]!.x;
    await this.fund(data, poorest, TOP_UP);
    return poorest;
  }

  private async available(external: string): Promise<bigint> {
    const rows: Array<{ available: string }> = await this.ds.query(
      `SELECT available FROM cash_balances WHERE participant_id = $1`,
      [this.id(external)],
    );
    return BigInt(rows[0]?.available ?? 0);
  }

  /** A trader collects 300 kg of their largest receipt at its site. */
  private async collect(data: Dataset, trader: string) {
    const rows: Array<{ id: string; siteId: string }> = await this.ds.query(
      `SELECT id, site_id AS "siteId" FROM warehouse_receipts
        WHERE owner_id = $1 AND status = 'issued' AND quantity >= 300
          AND purpose = 'for_sale'
        ORDER BY quantity DESC, id LIMIT 1`,
      [this.id(trader)],
    );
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

  /** A farmer takes half their money out (whole thousands): asked for and paid. */
  private async withdraw(data: Dataset, farmer: string) {
    const half = (await this.available(farmer)) / 2n / 100_000n;
    if (half < 1n) return;
    const withdrawals = this.get(WithdrawalsService);
    const out = await withdrawals.request(
      await this.as(farmer),
      poishaToTaka(half * 100_000n),
    );
    await withdrawals.pay(
      await this.accountant(data),
      out.id,
      this.ref('PAYOUT'),
    );
  }

  /** The ledger's market price: its last trade's, else the opening price. */
  private async lastPrice(code: string): Promise<bigint> {
    const rows: Array<{ price: string }> = await this.ds.query(
      `SELECT price FROM trades WHERE product_code = $1 ORDER BY id DESC LIMIT 1`,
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
    for (const [d, purpose] of loans) {
      if (d)
        await this.deposit(data, { ...d, quantity: 600 }, 180, true, purpose);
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
        storageBay: `Bay ${String.fromCharCode(65 + (this.refCount % 6))}-${(this.refCount % 9) + 1}`,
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

  /** The Accounts person who records pay-ins and pays withdrawals. */
  private accountant(data: Dataset): Promise<AuthUser> {
    return this.as(data.people.accounts[0]!);
  }

  /**
   * Two of the exchange's accounts: one for the business, one holding
   * traders' balances, where pay-ins go.
   */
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
    this.balances = (
      await account(
        true,
        `20421120${this.tag.slice(0, 8).replace(/\D/g, '3').padEnd(8, '3')}`,
      )
    ).id;
  }

  /** A trader sends money in; returns the pay-in. */
  private async payIn(who: string, amount: string): Promise<string> {
    // The ledger's today (in the past, while the market's past is entered),
    // but never after the wall clock's: the ledger's clock can be ahead of
    // it (tests move it forward), and a proof may not be dated in future.
    const wall = bdDate(new Date());
    const chain = await this.today();
    const today = chain < wall ? chain : wall;
    return (
      await this.get(CashService).submit(
        await this.as(who),
        {
          paymentAccountId: this.balances,
          amount,
          transferredOn: today,
          method: PaymentMethod.CASH,
          reference: this.ref('SLIP'),
        },
        [this.slip(`pay-in-${who}`)],
      )
    ).id;
  }

  /** A pay-in recorded by Accounts against the statement: credited at once. */
  private async fund(data: Dataset, who: string, amount: string) {
    const id = await this.payIn(who, amount);
    await this.get(CashService).record(await this.accountant(data), id, {
      statementReference: this.ref('STMT'),
      amount,
    });
  }

  /**
   * Three more pay-ins: two recorded (the buyers have more to spend) and
   * one just sent, waiting for Accounts; two withdrawals; and the day's
   * count.
   */
  private async cash(data: Dataset) {
    const recorder = await this.accountant(data);
    const accounts = this.get(PaymentAccountsService);
    const [b1, b2] = data.people.buyer;
    await this.fund(data, b1!, '50000');
    await this.fund(data, b2!, '20000');
    await this.payIn(b1!, '15000');

    // The first buyer takes some out: one paid by Accounts, one waiting.
    await this.bankDetails(data, b1!);
    const withdrawals = this.get(WithdrawalsService);
    const buyer = await this.as(b1!);
    const out = await withdrawals.request(buyer, '10000');
    await withdrawals.pay(recorder, out.id, this.ref('PAYOUT'));
    await withdrawals.request(buyer, '5000');

    // Today's count: the bank holds what it should.
    const reconciliation = this.get(ReconciliationService);
    const { owed } = await reconciliation.expected();
    const inUse = await accounts.list(false, 'balances');
    await reconciliation.record(recorder!, {
      balances: inUse.map((a) => ({
        paymentAccountId: a.id,
        balance: a.id === this.balances ? poishaToTaka(owed) : '0',
      })),
      note: 'Morning count',
    });
  }

  /** A paying-in slip, as a phone photo. */
  private slip(label: string): Buffer {
    return Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x07]),
      Buffer.from('JFIF\0', 'latin1'),
      Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]),
      Buffer.from(`sample-${label}-${++this.photoCount}`, 'latin1'),
      Buffer.from([0xff, 0xd9]),
    ]);
  }

  private ref(kind: string): string {
    return `SEED-${kind}-${this.tag}-${String(++this.refCount).padStart(5, '0')}`;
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
