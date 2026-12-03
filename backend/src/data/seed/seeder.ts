import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { bdDate } from '../../common/time/bd-dates';
import type { AuthUser } from '../../modules/auth/auth-user';
import { BankAccountsService } from '../../modules/bank-accounts/bank-accounts.service';
import { poishaToTaka } from '../../blockchain/utils/money';
import { CashService } from '../../modules/cash/cash.service';
import { ReconciliationService } from '../../modules/cash/reconciliation.service';
import { WithdrawalsService } from '../../modules/cash/withdrawals.service';
import { PaymentAccountsService } from '../../modules/payment-accounts/payment-accounts.service';
import { PaymentMethod } from '../../modules/payment-proofs/payment-proof.enums';
import { PhotosService } from '../../modules/photos/photos.service';
import { RequestsService } from '../../modules/trade/requests.service';
import { TradeService } from '../../modules/trade/trade.service';
import { User } from '../../modules/users/entities/user.entity';
import { WarehouseService } from '../../modules/warehouse/warehouse.service';
import {
  ProductStatus,
  QualityMeasure,
} from '../../modules/products/product.enums';
import { MarketService } from '../../modules/orders/market.service';
import { ProductsService } from '../../modules/products/products.service';
import { ImportRecord } from '../entities/import-record.entity';
import { type Credential, Importer } from '../import/importer';
import { buildDataset, type Dataset, type DatasetDeposit } from './dataset';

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
    lotCount: 30,
  },
  {
    name: 'Rangpur Grain Store',
    districtCode: 'RANGPUR',
    address: 'Station Road, Rangpur',
    lotCount: 12,
  },
] as const;

export interface SeedSummary {
  people: number;
  receipts: number;
  products: number;
  stories: Record<string, number>;
  /** Every sample person's one-time password: the only way to sign in as them. */
  credentials: Credential[];
}

/**
 * Builds the sample world through the real services, so every record is on
 * the ledger exactly as if people had used the app: the people go in
 * through the importer, two warehouses open, then each seller's deposit is
 * taken through its story (held, re-checked, sold and paid out, part sold,
 * offers waiting), outside sellers list their own produce and a buyer posts
 * a request. Deterministic; refuses to run twice on the same data.
 */
/** Each sample product's opening price, taka a kg: about the market's. */
const OPENING_PRICES: Record<string, string> = {
  'MAIZE-BOG': '30.00',
  'PADDY-BRRI28-BOG': '32.00',
  'WHEAT-RNG': '45.00',
  'TURMERIC-RNG': '180.00',
};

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

export class Seeder {
  private readonly ds: DataSource;
  private ids = new Map<string, string>();
  private sites: string[] = [];
  private photoCount = 0;
  private refCount = 0;
  /**
   * In every payment reference: the ledger keeps used references for good,
   * so a reseed onto the same contracts must not repeat them.
   */
  private readonly tag = randomBytes(3).toString('hex').toUpperCase();

  constructor(
    private readonly app: INestApplicationContext,
    private readonly opts: { scale: number; log: (m: string) => void },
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
    // then the standard products traded there.
    await this.openSites(data);
    const products = await this.defineProducts(data);

    // 3. Each deposit through its story.
    const summary: SeedSummary = {
      people: Object.values(data.people).flat().length,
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

    // 4. Outside sellers and a buyer's request.
    await this.outsideSellers(data);
    await this.buyerRequest(data);

    // 5. The exchange's bank accounts, and money paid in.
    await this.cash(data);
    await records.insert({
      ...MARKER,
      internalId: String(data.deposits.length),
    });
    return summary;
  }

  // --- Stories -------------------------------------------------------------------

  private async story(data: Dataset, d: DatasetDeposit): Promise<void> {
    const receipt = await this.deposit(data, d);
    const seller = await this.as(d.sellerId);
    const trade = this.get(TradeService);
    const [b1, b2] = data.people.buyer;
    switch (d.story) {
      case 'stored':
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
        return;
      }
      case 'sold-and-paid-out': {
        const listing = await trade.listReceipt(seller, {
          receiptId: receipt,
          askingUnitPrice: '32',
        });
        const offer = await this.paidDeal(
          data,
          seller,
          listing.id,
          b1,
          d.quantity,
          '31',
        );
        const buyer = await this.as(b1);
        await trade.confirmDelivery(buyer, offer, { quantity: d.quantity });
        await trade.confirmDelivery(await this.operator(data, d.site), offer, {
          quantity: d.quantity,
        });
        await this.bankDetails(data, d.sellerId);
        await trade.recordSellerPayout(
          await this.accounts(data),
          offer,
          this.ref('PAYOUT'),
        );
        return;
      }
      case 'part-sold': {
        const listing = await trade.listReceipt(seller, {
          receiptId: receipt,
          askingUnitPrice: '26',
        });
        // Paid: the buyer's part is split off, waiting to be collected.
        await this.paidDeal(data, seller, listing.id, b2, 2000, '25');
        return;
      }
      case 'open-offers': {
        const listing = await trade.listReceipt(seller, {
          receiptId: receipt,
          askingUnitPrice: '34',
        });
        const deal = await trade.makeOffer(await this.as(b1), listing.id, {
          quantity: 800,
          unitPrice: '33.50',
        });
        await trade.approveOffer(seller, deal.id); // awaits the buyer's payment
        await trade.makeOffer(await this.as(b2), listing.id, {
          quantity: 500,
          unitPrice: '33',
        }); // awaits the seller's decision
        return;
      }
    }
  }

  /** Two outside sellers: one listing approved with an offer on it, one waiting for an admin. */
  private async outsideSellers(data: Dataset) {
    const trade = this.get(TradeService);
    const [s1, s2] = data.outsideSellers;
    const first = await this.as(s1);
    const approved = await trade.listExternal(first, {
      produceCode: 'ONION',
      quantity: 1500,
      askingUnitPrice: '58',
      districtCode: 'PABNA',
      description: 'Dry red onions, sorted and bagged',
      photoIds: [await this.photo(first, 'onions')],
    });
    await trade.approveListing(await this.admin(data), approved.id);
    await trade.makeOffer(await this.as(data.people.buyer[2]), approved.id, {
      quantity: 400,
      unitPrice: '56',
    });
    const second = await this.as(s2);
    await trade.listExternal(second, {
      produceCode: 'GARLIC',
      quantity: 600,
      askingUnitPrice: '140',
      districtCode: 'NATORE',
      description: 'Local garlic, this season',
      photoIds: [],
    });
  }

  private async buyerRequest(data: Dataset) {
    const buyer = await this.as(data.people.buyer[2]);
    await this.get(RequestsService).post(buyer, {
      produceCode: 'PADDY',
      quantity: 3000,
      maxUnitPrice: '30',
      validUntil: this.day(await this.today(), 30),
    });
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
   * The seller brings the crop in; the site's operator records it with a
   * reading for each of the product's limits, and the inspector confirms it.
   */
  private async deposit(data: Dataset, d: DatasetDeposit): Promise<string> {
    const today = await this.today();
    const warehouse = this.get(WarehouseService);
    const receipt = await warehouse.issue(await this.operator(data, d.site), {
      sellerId: this.id(d.sellerId),
      productCode: d.productCode,
      readings: READINGS[d.productCode],
      quantity: d.quantity,
      intakeDate: today,
      expiresOn: this.day(today, 180),
      bagCount: Math.ceil(d.quantity / 50),
      storageBay: `Bay ${String.fromCharCode(65 + (this.refCount % 6))}-${(this.refCount % 9) + 1}`,
    } as never);
    this.refCount++;
    await warehouse.confirm(
      await this.as(data.people.inspector[0]),
      receipt.id,
    );
    return receipt.id;
  }

  /** An offer approved by an admin and paid, confirmed by Accounts. Returns the deal. */
  /** An offer the seller approved and Accounts saw paid. */
  private async paidDeal(
    data: Dataset,
    seller: AuthUser,
    listingId: number,
    buyerExternal: string,
    quantity: number,
    unitPrice: string,
  ): Promise<number> {
    const trade = this.get(TradeService);
    const offer = await trade.makeOffer(
      await this.as(buyerExternal),
      listingId,
      {
        quantity,
        unitPrice,
      },
    );
    await trade.approveOffer(seller, offer.id);
    await trade.confirmPayment(
      await this.accounts(data),
      offer.id,
      this.ref('SALE'),
    );
    return offer.id;
  }

  /** The seller gives their bank details; an admin verifies them. */
  /** Verified bank details of a seller or buyer: where their money goes. */
  private async bankDetails(data: Dataset, sellerExternal: string) {
    const bank = this.get(BankAccountsService);
    const seller = await this.as(sellerExternal);
    await bank.submit(seller, seller.id, {
      holderName: 'Account holder',
      // 13 digits derived from the seller's id: stable and distinct.
      accountNumber: BigInt(`0x${seller.id.replace(/-/g, '').slice(0, 12)}`)
        .toString()
        .padStart(13, '0')
        .slice(-13),
      // Sonali Bank, Bogra Bazar branch (on the bank list).
      routingNumber: '200100405',
    });
    await bank.verify(await this.admin(data), seller.id);
  }

  // --- Helpers -------------------------------------------------------------------

  /**
   * Two of the exchange's accounts, one for deal payments and one holding
   * traders' balances; three pay-ins: one approved by a second Accounts
   * person (the first buyer has a balance), one recorded and waiting for
   * that second person, and one just sent; and two withdrawals.
   */
  private async cash(data: Dataset) {
    const [recorder, approver] = await Promise.all(
      data.people.accounts.slice(0, 2).map((id) => this.as(id)),
    );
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
    const balances = await account(
      true,
      `20421120${this.tag.slice(0, 8).replace(/\D/g, '3').padEnd(8, '3')}`,
    );
    const cash = this.get(CashService);
    // A proof may not be dated after today by the wall clock, which the
    // ledger's clock can be ahead of (tests move it forward).
    const today = bdDate(new Date());
    const [b1, b2] = data.people.buyer;
    const pay = async (who: string, amount: string) =>
      (
        await cash.submit(
          await this.as(who),
          {
            paymentAccountId: balances.id,
            amount,
            transferredOn: today,
            method: PaymentMethod.CASH,
            reference: this.ref('SLIP'),
          },
          [this.slip(`pay-in-${who}`)],
        )
      ).id;
    const approved = await pay(b1!, '50000');
    await cash.record(recorder!, approved, {
      statementReference: this.ref('STMT'),
      amount: '50000',
    });
    await cash.approve(approver!, approved);
    const recorded = await pay(b2!, '20000');
    await cash.record(recorder!, recorded, {
      statementReference: this.ref('STMT'),
      amount: '20000',
    });
    await pay(b1!, '15000');

    // The first buyer takes some out: one paid and confirmed by the two
    // Accounts people, one waiting to be paid.
    await this.bankDetails(data, b1!);
    const withdrawals = this.get(WithdrawalsService);
    const buyer = await this.as(b1!);
    const out = await withdrawals.request(buyer, '10000');
    await withdrawals.pay(recorder!, out.id, this.ref('PAYOUT'));
    await withdrawals.confirm(approver!, out.id);
    await withdrawals.request(buyer, '5000');

    // Today's count: the bank holds what it should.
    const reconciliation = this.get(ReconciliationService);
    const { owed } = await reconciliation.expected();
    const inUse = await accounts.list(false, 'balances');
    await reconciliation.record(recorder!, {
      balances: inUse.map((a) => ({
        paymentAccountId: a.id,
        balance: a.id === balances.id ? poishaToTaka(owed) : '0',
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

  /** A tiny JPEG (structure only), unique per call, uploaded by `by`. */
  private async photo(by: AuthUser, label: string): Promise<string> {
    const data = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x07]),
      Buffer.from('JFIF\0', 'latin1'),
      Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]),
      Buffer.from(`sample-${label}-${++this.photoCount}`, 'latin1'),
      Buffer.from([0xff, 0xd9]),
    ]);
    return (await this.get(PhotosService).store(data, by.id)).id;
  }

  private ref(kind: string): string {
    return `SEED-${kind}-${this.tag}-${String(++this.refCount).padStart(5, '0')}`;
  }

  private id(external: string): string {
    const id = this.ids.get(external);
    if (!id) throw new Error(`${external} was not imported`);
    return id;
  }

  private async as(external: string): Promise<AuthUser> {
    const u = await this.ds
      .getRepository(User)
      .findOneByOrFail({ id: this.id(external) });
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

  private accounts(data: Dataset) {
    return this.as(data.people.accounts[0]);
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
