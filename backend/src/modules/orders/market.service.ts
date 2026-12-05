import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, In, Repository } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ContractsRegistry } from '../../blockchain/contracts.registry';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { codeToBytes32 } from '../../blockchain/utils/ids';
import { poishaToTaka, takaToPoisha } from '../../blockchain/utils/money';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import { searchWords, wordPattern } from '../../common/search/words';
import { bdDate } from '../../common/time/bd-dates';
import type { AuthUser } from '../auth/auth-user';
import { Product } from '../products/entities/product.entity';
import { ProductStatus } from '../products/product.enums';
import type {
  BidCostDto,
  BookLevelDto,
  FeeScheduleDto,
  ListMarketsQueryDto,
  MarketDto,
  OrderBookDto,
  SetFeeSlabsDto,
} from './dto/orders.dto';
import { ProductMarket } from './entities/product-market.entity';
import { OrderSide } from './orders.enums';

const BPS = 10_000n;

/** Today's price limit: what it is measured from, and the band around it. */
export interface Limits {
  reference: bigint;
  low: bigint;
  high: bigint;
}

/**
 * Each product's market: its order book as prices and kilograms (never
 * who), today's price limit, the opening price an admin sets before it
 * first trades, and what a bid would hold.
 */
@Injectable()
export class MarketService {
  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(ProductMarket)
    private readonly markets: Repository<ProductMarket>,
    private readonly dataSource: DataSource,
    private readonly contracts: ContractsRegistry,
    private readonly clock: ChainClock,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
  ) {}

  /**
   * The products on the ledger, in catalog order, each with its prices and
   * the best bid and ask waiting.
   */
  async list(q: ListMarketsQueryDto): Promise<Paginated<MarketDto>> {
    const qb = this.products
      .createQueryBuilder('p')
      .where("p.chain_state = 'registered'");
    searchWords(q.q).forEach((w, i) => {
      qb.andWhere(
        new Brackets((b) => {
          for (const col of [
            'p.name',
            'p.name_bn',
            'p.variety',
            'p.variety_bn',
            'p.code',
          ]) {
            b.orWhere(`${col} ~* :w${i}`, { [`w${i}`]: wordPattern(w) });
          }
        }),
      );
    });
    const [rows, total] = await qb
      .orderBy('p.sort_order', 'ASC')
      .addOrderBy('p.name', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    const codes = rows.map((p) => p.code);
    const [markets, best, now] = await Promise.all([
      codes.length ? this.markets.findBy({ productCode: In(codes) }) : [],
      codes.length
        ? this.dataSource.query<
            Array<{ code: string; bid: string | null; ask: string | null }>
          >(
            `SELECT "product_code" AS "code",
                    MAX("price") FILTER (WHERE "side" = 'bid') AS "bid",
                    MIN("price") FILTER (WHERE "side" = 'ask') AS "ask"
               FROM "orders"
              WHERE "product_code" = ANY($1) AND "status" = 'open'
              GROUP BY "product_code"`,
            [codes],
          )
        : [],
      this.clock.now(),
    ]);
    const marketOf = new Map(markets.map((m) => [m.productCode, m]));
    const bestOf = new Map(best.map((b) => [b.code, b]));
    const taka = (p: bigint | string | null | undefined) =>
      p == null ? null : poishaToTaka(BigInt(p));
    return new Paginated(
      rows.map((p) => {
        const market = marketOf.get(p.code) ?? null;
        const b = bestOf.get(p.code);
        return {
          product: { code: p.code, name: p.name, nameBn: p.nameBn },
          priceUnit: p.priceUnitCode,
          priceUnitSize: p.priceUnitSize,
          active: tradable(p),
          referencePrice: taka(this.limits(p, market, now)?.reference),
          lastPrice: taka(market?.lastPrice),
          bestBid: taka(b?.bid),
          bestAsk: taka(b?.ask),
          traded: market?.traded ?? false,
        };
      }),
      total,
      q,
    );
  }

  /** A product's book: the best prices on each side, with today's limit. */
  async book(code: string, levels: number): Promise<OrderBookDto> {
    const product = await this.product(code);
    const market = await this.markets.findOneBy({ productCode: code });
    const limits = this.limits(product, market, await this.clock.now());
    const [bids, asks] = await Promise.all([
      this.levels(code, OrderSide.BID, levels),
      this.levels(code, OrderSide.ASK, levels),
    ]);
    const taka = (p: bigint | null | undefined) =>
      p == null ? null : poishaToTaka(p);
    return {
      product: { code, name: product.name, nameBn: product.nameBn },
      priceUnit: product.priceUnitCode,
      priceUnitSize: product.priceUnitSize,
      tick: poishaToTaka(BigInt(product.tickPoisha)),
      active: tradable(product),
      referencePrice: taka(limits?.reference),
      low: taka(limits?.low),
      high: taka(limits?.high),
      lastPrice: taka(market?.lastPrice),
      traded: market?.traded ?? false,
      bids,
      asks,
    };
  }

  /**
   * An admin sets the price a product's daily limit is measured from until
   * it first trades. No order is taken before one is set.
   */
  async setOpeningPrice(
    actor: AuthUser,
    code: string,
    priceTaka: string,
  ): Promise<OrderBookDto> {
    const product = await this.product(code);
    const price = takaToPoisha(priceTaka);
    this.onTick(product, price);
    const market = await this.markets.findOneBy({ productCode: code });
    if (market?.traded) {
      throw new ConflictException({
        message:
          'This product has traded: its daily limit now follows its trades',
        code: ErrorCode.OPENING_PRICE_LOCKED,
      });
    }
    const result = await this.tx.send(actor.keyIndex, 'OrderBook', (c) =>
      c.setOpeningPrice.populateTransaction(codeToBytes32(code), price),
    );
    await this.applier.apply(result);
    return this.book(code, 10);
  }

  /** The fee slabs as the ledger has them now: one read, always current. */
  async feeSchedule(): Promise<FeeScheduleDto> {
    const [caps, fees] = await this.contracts.get('OrderBook').getFeeSlabs();
    return {
      slabs: fees.map((fee, i) => ({
        upTo: i < caps.length ? poishaToTaka(caps[i]) : null,
        fee: poishaToTaka(fee),
      })),
    };
  }

  /** The super admin sets the slabs; each trade pays the fees of its time. */
  async setFeeSchedule(
    actor: AuthUser,
    dto: SetFeeSlabsDto,
  ): Promise<FeeScheduleDto> {
    const last = dto.slabs[dto.slabs.length - 1];
    const caps = dto.slabs
      .slice(0, -1)
      .map((x) => (x.upTo ? takaToPoisha(x.upTo) : 0n));
    const rising = caps.every((c, i) => c > 0n && (i === 0 || c > caps[i - 1]));
    if (!rising || (last.upTo !== undefined && last.upTo !== null)) {
      throw new UnprocessableEntityException({
        message:
          'Each slab but the last needs a cap above the one before; the last has none',
        code: ErrorCode.FEE_SLABS_INVALID,
      });
    }
    const fees = dto.slabs.map((x) => takaToPoisha(x.fee));
    const result = await this.tx.send(actor.keyIndex, 'OrderBook', (c) =>
      c.setFeeSlabs.populateTransaction(caps, fees),
    );
    await this.applier.apply(result);
    return this.feeSchedule();
  }

  /** What a bid of `quantity` kg at `price` holds: its total and the fee. */
  async bidCost(
    code: string,
    quantity: number,
    priceTaka: string,
  ): Promise<BidCostDto> {
    await this.product(code);
    const { total, fee } = await this.cost(
      code,
      quantity,
      takaToPoisha(priceTaka),
    );
    return {
      total: poishaToTaka(total),
      fee: poishaToTaka(fee),
      locked: poishaToTaka(total + fee),
    };
  }

  /** The ledger's own reckoning, at today's fee slabs. */
  async cost(
    code: string,
    quantity: number,
    price: bigint,
  ): Promise<{ total: bigint; fee: bigint }> {
    const [total, fee] = await this.contracts
      .get('OrderBook')
      .bidCost(codeToBytes32(code), quantity, price);
    return { total, fee };
  }

  /**
   * The checks an order's price must pass, as the ledger makes them, each
   * with its own reason: on the product's tick, and within today's limit
   * once an opening price is set.
   */
  async checkPrice(product: Product, price: bigint, now: Date): Promise<void> {
    this.onTick(product, price);
    const market = await this.markets.findOneBy({
      productCode: product.code,
    });
    const limits = this.limits(product, market, now);
    if (!limits) {
      throw new UnprocessableEntityException({
        message:
          'This product takes orders once an admin sets its opening price',
        code: ErrorCode.ORDER_NO_OPENING_PRICE,
      });
    }
    if (price < limits.low || price > limits.high) {
      throw new UnprocessableEntityException({
        message: `Today the price must be from ${poishaToTaka(limits.low)} to ${poishaToTaka(limits.high)}`,
        code: ErrorCode.ORDER_PRICE_OUTSIDE_LIMIT,
        details: {
          low: poishaToTaka(limits.low),
          high: poishaToTaka(limits.high),
        },
      });
    }
  }

  /**
   * Today's limit: the last price before today (Dhaka time), or the opening
   * price before any trade, and the product's share either side of it.
   * Null when no price is set yet.
   */
  limits(
    product: Product,
    market: ProductMarket | null,
    now: Date,
  ): Limits | null {
    const reference =
      market?.lastTradeDay === bdDate(now)
        ? market.previousClose
        : (market?.lastPrice ?? null);
    if (reference === null) return null;
    const band = (reference * BigInt(product.priceLimitBps)) / BPS;
    return { reference, low: reference - band, high: reference + band };
  }

  /** A product that exists, or 404. */
  async product(code: string): Promise<Product> {
    const product = await this.products.findOneBy({ code });
    if (!product) {
      throw new NotFoundException({
        message: 'Product not found',
        code: ErrorCode.PRODUCT_NOT_FOUND,
      });
    }
    return product;
  }

  private onTick(product: Product, price: bigint): void {
    const tick = BigInt(product.tickPoisha);
    if (price <= 0n || price % tick !== 0n) {
      throw new UnprocessableEntityException({
        message: `The price must be a whole number of steps of ${poishaToTaka(tick)}`,
        code: ErrorCode.ORDER_PRICE_OFF_TICK,
        details: { tick: poishaToTaka(tick) },
      });
    }
  }

  private async levels(
    code: string,
    side: OrderSide,
    n: number,
  ): Promise<BookLevelDto[]> {
    const rows = await this.dataSource.query<
      Array<{ price: string; quantity: string; orders: string }>
    >(
      `SELECT "price", SUM("remaining") AS "quantity", COUNT(*) AS "orders"
         FROM "orders"
        WHERE "product_code" = $1 AND "side" = $2 AND "status" = 'open'
        GROUP BY "price"
        ORDER BY "price" ${side === OrderSide.BID ? 'DESC' : 'ASC'}
        LIMIT $3`,
      [code, side, n],
    );
    return rows.map((r) => ({
      price: poishaToTaka(BigInt(r.price)),
      quantity: Number(r.quantity),
      orders: Number(r.orders),
    }));
  }
}

/** Takes orders: registered on the ledger and not paused. */
export function tradable(product: Product): boolean {
  return (
    product.chainState === 'registered' &&
    product.status === ProductStatus.ACTIVE
  );
}
