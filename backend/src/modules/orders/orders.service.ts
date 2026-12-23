import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, type SelectQueryBuilder } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { KeyService } from '../../blockchain/keys/key.service';
import {
  type TxResult,
  TransactionService,
} from '../../blockchain/tx/transaction.service';
import {
  bytes32ToUuidOrNull,
  codeToBytes32,
  uuidToBytes32,
} from '../../blockchain/utils/ids';
import { poishaToTaka, takaToPoisha } from '../../blockchain/utils/money';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import {
  bdDate,
  bdDayEnd,
  bdLastDay,
  isPastDay,
} from '../../common/time/bd-dates';
import type { AuthUser } from '../auth/auth-user';
import { amountOf } from '../../common/search/amount';
import { Product } from '../products/entities/product.entity';
import { ChainState, User } from '../users/entities/user.entity';
import { PeopleNames } from '../users/people-names';
import { PersonSearch } from '../users/person-search';
import { actsForLender, lenderSeenBy } from '../lenders/lender-side';
import { holdsRole, ParticipantStatus, Role } from '../users/roles';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { ReceiptStatus } from '../warehouse/warehouse.enums';
import {
  type ListOrdersQueryDto,
  type ListTradesQueryDto,
  OrderListStatus,
  type OrderDto,
  type PlaceAskDto,
  type PlaceBidDto,
  type TradeDto,
} from './dto/orders.dto';
import { Order } from './entities/order.entity';
import { Trade } from './entities/trade.entity';
import { MarketService, tradable } from './market.service';
import { requireForSale } from '../warehouse/receipt-purpose';
import {
  ORDER_MAX_DAYS,
  OrderSide,
  OrderStatus,
  TradeStatus,
} from './orders.enums';

/** Who sees every order and trade, and who was on each side. */
const OFFICE: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);

/** Times a placed order is carried on at once before the job takes over. */
const CARRY_ON_ROUNDS = 5;

/** An order's trades shown with it, at most. */
const ORDER_TRADES_MAX = 200;

/**
 * Traders' orders in the book (OrderBook) and the trades they make.
 *
 * A buyer bids for a product's kilograms at up to a price; the holder of a
 * receipt, buyer or seller, asks for at least a price, with the least they
 * sell to any one buyer. Each is signed with its owner's own key and
 * checked here first, rule by rule, so a refusal says why; the ledger is
 * the final word. A new order meets the other side at once; when matching
 * pauses at the ledger's limit, it is carried on here, and by a job after.
 *
 * Nobody learns who was on the other side of a trade: a trader sees their
 * own side only, against the exchange. The office sees both.
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(Trade) private readonly trades: Repository<Trade>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(WarehouseReceipt)
    private readonly receipts: Repository<WarehouseReceipt>,
    private readonly market: MarketService,
    private readonly clock: ChainClock,
    private readonly people: PeopleNames,
    private readonly search: PersonSearch,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
  ) {}

  // --- Placing and cancelling ---

  /** A verified buyer bids; they pay WeGro for each trade it makes. */
  async placeBid(actor: AuthUser, dto: PlaceBidDto): Promise<OrderDto> {
    const user = await this.verified(actor.id);
    if (!user || !holdsRole(user, Role.BUYER)) {
      throw new ForbiddenException({
        message: 'Only a verified buyer can bid',
        code: ErrorCode.ORDER_NOT_A_BUYER,
      });
    }
    const product = await this.tradableProduct(dto.productCode);
    const now = await this.clock.now();
    const price = takaToPoisha(dto.price);
    await this.market.checkPrice(product, price, now);
    const expiresAt = this.end(dto.endsOn, now, null);
    await this.checkOwn(actor.id, product.code, OrderSide.BID, price, now);
    return this.place(
      actor,
      {
        productCode: product.code,
        side: OrderSide.BID,
        receiptId: null,
        price,
        quantity: dto.quantity,
        minQuantity: 0,
        expiresAt,
      },
      async (id, hint) =>
        this.tx.send(actor.keyIndex, 'OrderBook', (c) =>
          c.placeBid.populateTransaction(
            uuidToBytes32(id),
            codeToBytes32(product.code),
            dto.quantity,
            price,
            seconds(expiresAt),
            hint,
          ),
        ),
    );
  }

  /** The holder of a receipt asks: its kilograms are held. */
  async placeAsk(actor: AuthUser, dto: PlaceAskDto): Promise<OrderDto> {
    const receipt = await this.receipts.findOneBy({
      id: dto.receiptId.toLowerCase(),
    });
    // A lender's own crop is sold by who acts for it; the order is the lender's.
    const lender =
      receipt &&
      (await actsForLender(this.orders.manager, actor, receipt.ownerId))
        ? receipt.ownerId
        : null;
    if (!lender) {
      const user = await this.verified(actor.id);
      if (
        !user ||
        !(holdsRole(user, Role.BUYER) || holdsRole(user, Role.SELLER))
      ) {
        throw new ForbiddenException({
          message: 'Only a verified buyer or seller holds money here',
          code: ErrorCode.NOT_A_TRADER,
        });
      }
    }
    const owner = lender ?? actor.id;
    if (!receipt || receipt.ownerId !== owner) {
      throw new NotFoundException({
        message: 'Receipt not found',
        code: ErrorCode.RECEIPT_NOT_FOUND,
      });
    }
    if (receipt.status !== ReceiptStatus.ISSUED) {
      throw new ConflictException({
        message: `Only an issued receipt can be used for this; this one is ${receipt.status}`,
        code: ErrorCode.RECEIPT_NOT_ISSUED,
        details: { status: receipt.status },
      });
    }
    requireForSale(receipt);
    const now = await this.clock.now();
    if (isPastDay(receipt.expiresOn, now)) {
      throw new ConflictException({
        message:
          'This receipt has expired; the site must re-check and extend it first',
        code: ErrorCode.RECEIPT_EXPIRED,
      });
    }
    const product = await this.tradableProduct(receipt.productCode ?? '');
    // Whole units of the receipt, the minimum too.
    for (const kg of [dto.quantity, dto.minQuantity]) {
      if (kg % receipt.unitKg !== 0) {
        throw new UnprocessableEntityException({
          message: `Kilograms must be whole units of this receipt: multiples of ${receipt.unitKg} kg`,
          code: ErrorCode.QUANTITY_NOT_WHOLE_UNITS,
          details: { unit: receipt.unitKg },
        });
      }
    }
    if (dto.minQuantity > dto.quantity) {
      throw new UnprocessableEntityException({
        message: `The least to one buyer must be at most the ${dto.quantity} kg offered`,
        code: ErrorCode.ORDER_MINIMUM_INVALID,
        details: { quantity: dto.quantity },
      });
    }
    const free = receipt.quantity - (await this.heldOn(receipt.id));
    if (dto.quantity > free) {
      throw new UnprocessableEntityException({
        message: `Only ${free} kg of this receipt is free to sell`,
        code: ErrorCode.ORDER_RECEIPT_SHORT,
        details: { free },
      });
    }
    const price = takaToPoisha(dto.price);
    await this.market.checkPrice(product, price, now);
    const expiresAt = this.end(dto.endsOn, now, receipt.expiresOn);
    await this.checkOwn(owner, product.code, OrderSide.ASK, price, now);
    return this.place(
      actor,
      {
        participantId: owner,
        productCode: product.code,
        side: OrderSide.ASK,
        receiptId: receipt.id,
        price,
        quantity: dto.quantity,
        minQuantity: dto.minQuantity,
        expiresAt,
      },
      (id, hint) =>
        this.tx.send(actor.keyIndex, 'OrderBook', (c) =>
          c.placeAsk.populateTransaction(
            uuidToBytes32(id),
            receipt.id,
            dto.quantity,
            dto.minQuantity,
            price,
            seconds(expiresAt),
            hint,
          ),
        ),
    );
  }

  /** The owner cancels an open order: what is left is released. */
  async cancel(actor: AuthUser, id: string): Promise<OrderDto> {
    const order = await this.orders.findOneBy({ id });
    if (
      !order ||
      (order.participantId !== actor.id &&
        !(await actsForLender(
          this.orders.manager,
          actor,
          order.participantId,
        ))) ||
      order.status === OrderStatus.SUBMITTED
    ) {
      throw orderNotFound();
    }
    if (order.status !== OrderStatus.OPEN) {
      throw new ConflictException({
        message: `This order is ${order.status}`,
        code: ErrorCode.ORDER_NOT_OPEN,
        details: { status: order.status },
      });
    }
    const result = await this.tx.send(actor.keyIndex, 'OrderBook', (c) =>
      c.cancelOrder.populateTransaction(uuidToBytes32(id)),
    );
    await this.applier.apply(result);
    return this.one(actor, id);
  }

  /**
   * Carries on matching an order that paused at the ledger's limit, as the
   * platform (anyone may). Its flag is cleared first: the result's events,
   * once applied, set it again if it paused again.
   */
  async matchMore(id: string): Promise<TxResult> {
    const result = await this.tx.send(
      KeyService.OPERATOR_INDEX,
      'OrderBook',
      (c) => c.matchMore.populateTransaction(uuidToBytes32(id)),
    );
    if (!pausedIn(result, id)) {
      await this.orders.update({ id }, { needsMatching: false });
    }
    return result;
  }

  /** Ends an order past its end, as the platform (anyone may). */
  expire(id: string): Promise<TxResult> {
    return this.tx.send(KeyService.OPERATOR_INDEX, 'OrderBook', (c) =>
      c.expireOrder.populateTransaction(uuidToBytes32(id)),
    );
  }

  // --- Reading ---

  async list(
    actor: AuthUser,
    q: ListOrdersQueryDto,
  ): Promise<Paginated<OrderDto>> {
    const qb = this.orders
      .createQueryBuilder('o')
      .innerJoin('o.product', 'p')
      .where('o.status <> :submitted', { submitted: OrderStatus.SUBMITTED });
    const office = OFFICE.has(actor.role);
    if (!office) {
      // Theirs, and a bank's staff also their bank's.
      const lender = await lenderSeenBy(this.orders.manager, actor);
      qb.andWhere('o.participant_id IN (:...owners)', {
        owners: lender ? [actor.id, lender] : [actor.id],
      });
    }
    if (q.status === OrderListStatus.OPEN) {
      qb.andWhere('o.status = :open', { open: OrderStatus.OPEN });
    } else if (q.status === OrderListStatus.CLOSED) {
      qb.andWhere('o.status <> :open', { open: OrderStatus.OPEN });
    }
    if (q.side) qb.andWhere('o.side = :side', { side: q.side });
    this.narrow(qb, q.q, office ? ['o.participant_id'] : [], []);
    const [rows, total] = await qb
      .orderBy('o.created_at', 'DESC')
      .addOrderBy('o.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.orderDtos(actor, rows), total, q);
  }

  async one(actor: AuthUser, id: string): Promise<OrderDto> {
    const order = await this.visibleOrder(actor, id);
    return (await this.orderDtos(actor, [order]))[0]!;
  }

  /** An order's trades, oldest first, each as the reader may see it. */
  async tradesOf(actor: AuthUser, id: string): Promise<TradeDto[]> {
    const order = await this.visibleOrder(actor, id);
    const rows = await this.trades.find({
      where: order.side === OrderSide.BID ? { bidId: id } : { askId: id },
      order: { id: 'ASC' },
      take: ORDER_TRADES_MAX,
    });
    return this.tradeDtos(actor, rows);
  }

  async listTrades(
    actor: AuthUser,
    q: ListTradesQueryDto,
  ): Promise<Paginated<TradeDto>> {
    const qb = this.trades.createQueryBuilder('t').innerJoin('t.product', 'p');
    const office = OFFICE.has(actor.role);
    if (!office) {
      // A bank's staff also see what their bank sold.
      const lender = await lenderSeenBy(this.orders.manager, actor);
      qb.where('(t.buyer_id = :me OR t.seller_id IN (:...sellers))', {
        me: actor.id,
        sellers: lender ? [actor.id, lender] : [actor.id],
      });
    }
    if (q.status) qb.andWhere('t.status = :status', { status: q.status });
    this.narrow(qb, q.q, office ? ['t.buyer_id', 't.seller_id'] : [], [
      't.total',
    ]);
    // Waiting for payment: the nearest deadline first.
    if (q.status === TradeStatus.AWAITING_PAYMENT) {
      qb.orderBy('t.due_at', 'ASC').addOrderBy('t.id', 'ASC');
    } else {
      qb.orderBy('t.id', 'DESC');
    }
    const [rows, total] = await qb.skip(q.skip).take(q.limit).getManyAndCount();
    return new Paginated(await this.tradeDtos(actor, rows), total, q);
  }

  async trade(actor: AuthUser, id: number): Promise<TradeDto> {
    const t = await this.trades.findOneBy({ id });
    if (
      !t ||
      (!OFFICE.has(actor.role) &&
        t.buyerId !== actor.id &&
        t.sellerId !== actor.id &&
        t.sellerId !== (await lenderSeenBy(this.orders.manager, actor)))
    ) {
      throw new NotFoundException({
        message: 'Trade not found',
        code: ErrorCode.TRADE_NOT_FOUND,
      });
    }
    return (await this.tradeDtos(actor, [t]))[0]!;
  }

  // --- Internals ---

  /**
   * Saves the order before it is sent (so the ledger's events find it),
   * sends it, drops it if the ledger refuses it, and carries on matching
   * if it paused.
   */
  private async place(
    actor: AuthUser,
    o: Pick<
      Order,
      | 'productCode'
      | 'side'
      | 'receiptId'
      | 'price'
      | 'quantity'
      | 'minQuantity'
      | 'expiresAt'
    > & { participantId?: string },
    send: (id: string, hint: bigint) => Promise<TxResult>,
  ): Promise<OrderDto> {
    const id = randomUUID();
    await this.orders.insert({
      id,
      ...o,
      participantId: o.participantId ?? actor.id,
      remaining: o.quantity,
      status: OrderStatus.SUBMITTED,
    });
    let result: TxResult;
    try {
      result = await send(id, await this.hint(o.productCode, o.side, o.price));
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.orders.delete({ id });
      }
      throw error;
    }
    await this.applier.apply(result);
    await this.carryOn(id, result);
    return this.one(actor, id);
  }

  /**
   * Matching paused at the ledger's limit: carried on a few times at once;
   * if it still has more, or a round fails, the matching job takes over.
   * The order is placed whatever happens here.
   */
  private async carryOn(id: string, placed: TxResult): Promise<void> {
    let paused = pausedIn(placed, id);
    for (let round = 0; paused && round < CARRY_ON_ROUNDS; round++) {
      try {
        const result = await this.matchMore(id);
        await this.applier.apply(result);
        paused = pausedIn(result, id);
      } catch (error) {
        this.logger.warn(
          `Matching order ${id} paused; the job carries on: ${error instanceof Error ? error.message : String(error)}`,
        );
        return;
      }
    }
  }

  /**
   * Where to start looking for the order's price in the book: the nearest
   * price at or better than it on its side, or 0 (the best).
   */
  private async hint(
    code: string,
    side: OrderSide,
    price: bigint,
  ): Promise<bigint> {
    const bid = side === OrderSide.BID;
    const rows = await this.orders.query<Array<{ hint: string | null }>>(
      `SELECT ${bid ? 'MIN' : 'MAX'}("price") AS "hint" FROM "orders"
        WHERE "product_code" = $1 AND "side" = $2 AND "status" = 'open'
          AND "price" ${bid ? '>=' : '<='} $3`,
      [code, side, price.toString()],
    );
    return BigInt(rows[0]?.hint ?? 0);
  }

  /** A verified participant whose key is on the ledger, or null. */
  private async verified(id: string): Promise<User | null> {
    const user = await this.users.findOneBy({ id });
    return user?.status === ParticipantStatus.VERIFIED &&
      user.chainState === ChainState.CONFIRMED
      ? user
      : null;
  }

  private async tradableProduct(code: string): Promise<Product> {
    const product = await this.market.product(code);
    if (!tradable(product)) {
      throw new ConflictException({
        message: 'This product takes no orders now',
        code: ErrorCode.ORDER_PRODUCT_PAUSED,
      });
    }
    return product;
  }

  /**
   * When an order ending on `endsOn` ends: the end of that day, Dhaka time.
   * From today to 29 days ahead, and an ask's no later than its receipt's
   * last day.
   */
  private end(endsOn: string, now: Date, receiptLastDay: string | null): Date {
    const today = bdDate(now);
    let latest = bdDate(
      new Date(Date.parse(`${today}T00:00:00Z`) + ORDER_MAX_DAYS * 86_400_000),
    );
    if (receiptLastDay !== null && receiptLastDay < latest) {
      latest = receiptLastDay;
    }
    if (endsOn < today || endsOn > latest) {
      throw new UnprocessableEntityException({
        message: `The order must end between ${today} and ${latest}`,
        code: ErrorCode.ORDER_END_INVALID,
        details: { earliest: today, latest },
      });
    }
    return new Date(bdDayEnd(endsOn) * 1000);
  }

  /**
   * Refuses an order that would meet one of the trader's own open orders
   * (not past its end) on the other side, as the ledger does.
   */
  private async checkOwn(
    me: string,
    code: string,
    side: OrderSide,
    price: bigint,
    now: Date,
  ): Promise<void> {
    const bid = side === OrderSide.BID;
    const theirs = await this.orders
      .createQueryBuilder('o')
      .where('o.participant_id = :me AND o.product_code = :code', { me, code })
      .andWhere('o.side = :other AND o.status = :open', {
        other: bid ? OrderSide.ASK : OrderSide.BID,
        open: OrderStatus.OPEN,
      })
      .andWhere('o.expires_at > :now', { now })
      .andWhere(`o.price ${bid ? '<=' : '>='} :price`, {
        price: price.toString(),
      })
      .orderBy('o.price', bid ? 'ASC' : 'DESC')
      .getOne();
    if (theirs) {
      throw new ConflictException({
        message: `This would meet your own ${theirs.side} at ${poishaToTaka(theirs.price)}; change the price or cancel that order`,
        code: ErrorCode.ORDER_CROSSES_OWN,
        details: { orderId: theirs.id, price: poishaToTaka(theirs.price) },
      });
    }
  }

  /**
   * Kilograms of a receipt its open asks hold, its trades waiting for
   * payment hold, or set aside for its collection.
   */
  private async heldOn(receiptId: string): Promise<number> {
    const rows = await this.orders.query<Array<{ held: string | null }>>(
      `SELECT COALESCE((SELECT SUM("remaining") FROM "orders"
                WHERE "receipt_id" = $1 AND "status" IN ('submitted', 'open')), 0)
            + COALESCE((SELECT SUM("quantity") FROM "trades"
                WHERE "receipt_id" = $1 AND "status" = 'awaiting_payment'), 0)
            + COALESCE((SELECT SUM("quantity") FROM "releases"
                WHERE "receipt_id" = $1
                  AND "status" IN ('submitted', 'requested', 'handed_over', 'disputed')), 0) AS "held"`,
      [receiptId],
    );
    return Number(rows[0]?.held ?? 0);
  }

  /**
   * Narrows a list to what `q` finds: a product (its code, or words of its
   * name in either language), an amount in the `amounts` columns, or a
   * person in the `people` columns.
   */
  private narrow<T extends Order | Trade>(
    qb: SelectQueryBuilder<T>,
    q: string | undefined,
    people: readonly string[],
    amounts: readonly string[],
  ): void {
    const text = q?.trim();
    if (!text) return;
    const parts = [
      'p.code = :productCode',
      '(p.name ILIKE :productName OR p.name_bn ILIKE :productName)',
    ];
    const params: Record<string, unknown> = {
      productCode: text.toUpperCase(),
      productName: `%${text.replace(/[%_\\]/g, '\\$&')}%`,
    };
    const amount = amounts.length > 0 ? amountOf(text) : null;
    if (amount != null) {
      parts.push(...amounts.map((c) => `${c} = :searchAmount`));
      params.searchAmount = amount.toString();
    }
    people.forEach((column, i) => {
      const who = this.search.condition(column, text, `P${i}`);
      if (who) {
        parts.push(who.sql);
        Object.assign(params, who.params);
      }
    });
    qb.andWhere(`(${parts.join(' OR ')})`, params);
  }

  private async visibleOrder(actor: AuthUser, id: string): Promise<Order> {
    const order = await this.orders.findOneBy({ id });
    if (
      !order ||
      order.status === OrderStatus.SUBMITTED ||
      (!OFFICE.has(actor.role) &&
        order.participantId !== actor.id &&
        order.participantId !==
          (await lenderSeenBy(this.orders.manager, actor)))
    ) {
      throw orderNotFound();
    }
    return order;
  }

  private async productsOf(codes: string[]): Promise<Map<string, Product>> {
    const rows = await this.products.findBy({ code: In([...new Set(codes)]) });
    return new Map(rows.map((p) => [p.code, p]));
  }

  private async orderDtos(actor: AuthUser, rows: Order[]): Promise<OrderDto[]> {
    if (rows.length === 0) return [];
    const office = OFFICE.has(actor.role);
    const [products, names] = await Promise.all([
      this.productsOf(rows.map((o) => o.productCode)),
      office
        ? this.people.names(rows.map((o) => o.participantId))
        : Promise.resolve(new Map<string, string>()),
    ]);
    return rows.map((o) => {
      const p = products.get(o.productCode)!;
      return {
        id: o.id,
        product: { code: p.code, name: p.name, nameBn: p.nameBn },
        side: o.side,
        status: o.status,
        stopReason: o.stopReason,
        receiptId: o.receiptId,
        price: poishaToTaka(o.price),
        ...this.market.unitOf(p),
        quantity: o.quantity,
        filled: o.quantity - o.remaining,
        remaining: o.remaining,
        minQuantity: o.minQuantity,
        endsOn: bdLastDay(seconds(o.expiresAt)),
        expiresAt: o.expiresAt,
        placedAt: o.placedAt,
        closedAt: o.closedAt,
        txHash: o.txHash?.trim() ?? null,
        ...(office && {
          owner: {
            id: o.participantId,
            fullName: names.get(o.participantId) ?? '',
          },
        }),
      };
    });
  }

  /**
   * Money the buyers' proofs add up to, per trade: accepted by Accounts,
   * and still under review.
   */
  async payments(
    ids: readonly number[],
  ): Promise<Map<number, { paid: bigint; underReview: bigint }>> {
    if (ids.length === 0) return new Map();
    const rows: Array<{ trade_id: number; paid: string; review: string }> =
      await this.trades.query(
        `SELECT trade_id,
                COALESCE(sum(amount) FILTER (WHERE status = 'accepted'), 0)::text AS paid,
                COALESCE(sum(amount) FILTER (WHERE status = 'pending'), 0)::text AS review
           FROM trade_proofs WHERE trade_id = ANY($1::int[]) GROUP BY trade_id`,
        [ids],
      );
    return new Map(
      rows.map((r) => [
        Number(r.trade_id),
        { paid: BigInt(r.paid), underReview: BigInt(r.review) },
      ]),
    );
  }

  /**
   * Trades as the reader may see them: the office sees both sides, with
   * who; a trader sees only their own side, against the exchange. The
   * buyer and the office also see what the buyer's proofs add up to.
   */
  private async tradeDtos(actor: AuthUser, rows: Trade[]): Promise<TradeDto[]> {
    if (rows.length === 0) return [];
    const office = OFFICE.has(actor.role);
    const [products, names, paidOf] = await Promise.all([
      this.productsOf(rows.map((t) => t.productCode)),
      office
        ? this.people.names(rows.flatMap((t) => [t.buyerId, t.sellerId]))
        : Promise.resolve(new Map<string, string>()),
      this.payments(
        rows.filter((t) => office || t.buyerId === actor.id).map((t) => t.id),
      ),
    ]);
    const person = (id: string) => ({ id, fullName: names.get(id) ?? '' });
    return rows.map((t) => {
      const p = products.get(t.productCode)!;
      const buy = {
        orderId: t.bidId,
        receiptId: t.newReceiptId?.trim() ?? null,
      };
      const sell = { orderId: t.askId, receiptId: t.receiptId.trim() };
      const base = {
        id: t.id,
        product: { code: p.code, name: p.name, nameBn: p.nameBn },
        quantity: t.quantity,
        price: poishaToTaka(t.price),
        ...this.market.unitOf(p),
        total: poishaToTaka(t.total),
        tradedAt: t.tradedAt,
        // Null only for a moment while the ledger is replayed.
        status: t.status!,
        dueAt: t.dueAt,
        paidAt: t.paidAt,
        expiredAt: t.expiredAt,
        onHold: t.pausedRemaining !== null,
        pausedRemainingSeconds: t.pausedRemaining,
        txHash: t.txHash.trim(),
      };
      const { paid, underReview } = paidOf.get(t.id) ?? {
        paid: 0n,
        underReview: 0n,
      };
      const left = t.total - paid - underReview;
      const payment = {
        paid: poishaToTaka(paid),
        underReview: poishaToTaka(underReview),
        remaining: poishaToTaka(left > 0n ? left : 0n),
      };
      if (office) {
        return {
          ...base,
          payment,
          buy: { ...buy, person: person(t.buyerId) },
          sell: { ...sell, person: person(t.sellerId) },
        };
      }
      return t.buyerId === actor.id
        ? { ...base, mySide: 'bought' as const, buy, payment }
        : { ...base, mySide: 'sold' as const, sell };
    });
  }
}

/** Whether the transaction's matching paused for this order. */
export function pausedIn(result: TxResult, id: string): boolean {
  return result.events.some(
    (e) =>
      e.contract === 'OrderBook' &&
      e.name === 'MatchingPaused' &&
      bytes32ToUuidOrNull(e.args.orderId) === id,
  );
}

function seconds(at: Date): number {
  return Math.floor(at.getTime() / 1000);
}

function orderNotFound(): NotFoundException {
  return new NotFoundException({
    message: 'Order not found',
    code: ErrorCode.ORDER_NOT_FOUND,
  });
}
