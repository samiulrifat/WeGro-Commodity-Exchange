import { Lender, WEGRO_LENDER_ID } from '../lenders/entities/lender.entity';
import { lenderSeenBy } from '../lenders/lender-side';
import { createHmac } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, QueryFailedError, Repository } from 'typeorm';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { poishaToTaka, takaToPoisha } from '../../blockchain/utils/money';
import {
  hashPaymentRef,
  normalisePaymentRef,
} from '../../blockchain/utils/payment-ref';
import { IdentityCryptoService } from '../../common/crypto/identity-crypto.service';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import type { EnvironmentVariables } from '../../config/env.validation';
import type { AuthUser } from '../auth/auth-user';
import { BankAccountsService } from '../bank-accounts/bank-accounts.service';
import {
  NotificationCategory,
  NotificationKind,
} from '../notifications/notification.enums';
import {
  type Note,
  NotificationWriter,
} from '../notifications/notification-writer';
import { Trade } from '../orders/entities/trade.entity';
import { TradeStatus } from '../orders/orders.enums';
import { Product } from '../products/entities/product.entity';
import { PeopleNames } from '../users/people-names';
import { PersonSearch } from '../users/person-search';
import { Role } from '../users/roles';
import type {
  AddTradeCostDto,
  CommissionDto,
  ListPayoutsQueryDto,
  PayoutDto,
} from './dto/payouts.dto';
import { ExchangeSetting } from './entities/exchange-setting.entity';
import { TradeCost } from './entities/trade-cost.entity';
import { shareOf } from './expected-payable';

/** Who sees every seller's payouts: those who pay sellers or check the books. */
const SEES_PAYOUTS: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);

/** The figures of a paid trade's payout, in poisha. */
interface Figures {
  realized: bigint;
  commission: bigint;
  costs: bigint;
  final: bigint;
}

/**
 * Paying sellers. Each paid trade's Realized Payable is its price; WeGro
 * keeps its commission at the rate the trade was realized at (on the
 * ledger), Accounts adds any Other Costs, and pays the Final Payable left
 * into the seller's verified bank account outside the ledger. The ledger
 * then records the payout once, only as a keyed fingerprint of its amount
 * and reference; the reference is used once, across payments in and out.
 */
@Injectable()
export class PayoutsService {
  private readonly logger = new Logger(PayoutsService.name);
  private readonly paymentRefSecret: string;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    private readonly dataSource: DataSource,
    @InjectRepository(Trade) private readonly trades: Repository<Trade>,
    @InjectRepository(TradeCost) private readonly costs: Repository<TradeCost>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(ExchangeSetting)
    private readonly settings: Repository<ExchangeSetting>,
    private readonly bankAccounts: BankAccountsService,
    private readonly crypto: IdentityCryptoService,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
    private readonly people: PeopleNames,
    private readonly writer: NotificationWriter,
    private readonly search: PersonSearch,
  ) {
    this.paymentRefSecret = config.get('PAYMENT_REF_SECRET', { infer: true });
  }

  // --- The commission rate ---

  async commission(): Promise<CommissionDto> {
    const row = await this.settings.findOneByOrFail({ id: 1 });
    return commissionDto(row.commissionBps);
  }

  /** The super admin sets the rate on the ledger, for trades paid from now on. */
  async setCommission(
    actor: AuthUser,
    percent: string,
  ): Promise<CommissionDto> {
    // Percent to two places is basis points, as taka to two places is poisha.
    const bps = Number(takaToPoisha(percent));
    const result = await this.tx.send(actor.keyIndex, 'OrderBook', (c) =>
      c.setCommissionRate.populateTransaction(bps),
    );
    await this.applier.apply(result);
    await this.notify(
      await this.writer.withRole(
        this.dataSource.manager,
        [Role.ACCOUNTS, Role.ADMIN],
        [actor.id],
      ),
      {
        category: NotificationCategory.OUTCOME,
        kind: NotificationKind.COMMISSION_RATE_SET,
        title: `WeGro's commission is now ${commissionDto(bps).percent}% of each trade paid from now on`,
        params: { percent: commissionDto(bps).percent },
        subject: null,
        key: `commission:${result.hash}`,
      },
    );
    return this.commission();
  }

  // --- Payouts ---

  /** Paid trades' payouts, still to pay (longest waiting first) or paid (latest first); searchable by seller. */
  async list(
    actor: AuthUser,
    q: ListPayoutsQueryDto,
  ): Promise<Paginated<PayoutDto>> {
    const qb = this.trades
      .createQueryBuilder('t')
      .where('t.status = :paid', { paid: TradeStatus.PAID })
      // WeGro selling its own crop pays nobody out: the money is WeGro's.
      .andWhere('t.seller_id <> :wegro', { wegro: WEGRO_LENDER_ID })
      .andWhere(
        q.tab === 'paid'
          ? 't.paid_out_at IS NOT NULL'
          : 't.paid_out_at IS NULL',
      );
    this.search.apply(qb, 't.seller_id', q.q);
    const [rows, total] = await qb
      .orderBy(
        q.tab === 'paid' ? 't.paid_out_at' : 't.paid_at',
        q.tab === 'paid' ? 'DESC' : 'ASC',
      )
      .addOrderBy('t.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(actor, rows), total, q);
  }

  /** One paid trade's payout: for its seller and payment staff. */
  async forTrade(actor: AuthUser, tradeId: number): Promise<PayoutDto> {
    const trade = await this.paidTrade(actor, tradeId);
    return (await this.dtos(actor, [trade]))[0]!;
  }

  /** Accounts adds an Other Cost while the seller is still to be paid; something must be left to pay. */
  async addCost(
    actor: AuthUser,
    tradeId: number,
    dto: AddTradeCostDto,
  ): Promise<PayoutDto> {
    const trade = await this.unpaidOut(actor, tradeId);
    const amount = takaToPoisha(dto.amount);
    const figures = await this.figures(trade);
    if (amount >= figures.final) {
      throw new UnprocessableEntityException({
        message: `Other Costs must leave something to pay: at most ${poishaToTaka(figures.final - 1n)} more`,
        code: ErrorCode.PAYOUT_COSTS_TOO_HIGH,
        details: { most: poishaToTaka(figures.final - 1n) },
      });
    }
    await this.costs.insert({
      tradeId,
      description: dto.description,
      amount,
      addedById: actor.id,
    });
    await this.notify([trade.sellerId], {
      category: NotificationCategory.OUTCOME,
      kind: NotificationKind.PAYOUT_COST_ADDED,
      title: `A cost of ৳${poishaToTaka(amount)} comes off your payout for trade #${tradeId}`,
      body: dto.description,
      params: {
        tradeId: String(tradeId),
        amount: poishaToTaka(amount),
        description: dto.description,
      },
      subject: { type: 'trade', id: tradeId },
      key: `payout:${tradeId}:cost:${Date.now()}`,
    });
    return this.forTrade(actor, tradeId);
  }

  /** Accounts takes an Other Cost back off, while the seller is still to be paid. */
  async removeCost(
    actor: AuthUser,
    tradeId: number,
    costId: string,
  ): Promise<PayoutDto> {
    await this.unpaidOut(actor, tradeId);
    const removed = await this.costs.delete({ id: costId, tradeId });
    if (!removed.affected) {
      throw new NotFoundException({
        message: 'This cost could not be found',
        code: ErrorCode.TRADE_COST_NOT_FOUND,
      });
    }
    return this.forTrade(actor, tradeId);
  }

  /**
   * Accounts paid the seller's Final Payable into their verified bank
   * account: the reference is kept encrypted, with one payout in flight per
   * trade; the ledger gets its keyed hash and the payout's fingerprint.
   */
  async pay(
    actor: AuthUser,
    tradeId: number,
    reference: string,
  ): Promise<PayoutDto> {
    const trade = await this.unpaidOut(actor, tradeId);
    const account = await this.bankAccounts.verifiedOf(actor, trade.sellerId);
    if (!account) {
      throw new UnprocessableEntityException({
        message: 'The seller has no verified bank account to pay into yet',
        code: ErrorCode.SELLER_NO_BANK_ACCOUNT,
      });
    }
    const ref = normaliseRef(reference);
    const refHash = hashPaymentRef(ref, this.paymentRefSecret);
    const { final } = await this.figures(trade);
    const payout = this.payoutHash(tradeId, final, ref);
    try {
      const claimed = await this.trades
        .createQueryBuilder()
        .update()
        .set({
          payoutAmount: final,
          payoutBankAccountId: account.id,
          payoutRefEnc: this.crypto.encrypt(ref, refContext(tradeId)),
          payoutRefHash: refHash,
          paidOutById: actor.id,
        })
        .where("id = :id AND status = 'paid' AND paid_out_at IS NULL", {
          id: tradeId,
        })
        .andWhere('(payout_ref_hash IS NULL OR payout_ref_hash = :refHash)', {
          refHash,
        })
        .execute();
      if (claimed.affected !== 1) {
        throw new ConflictException({
          message: "This seller's payout is already being recorded",
          code: ErrorCode.PAYOUT_RECORDING,
        });
      }
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '23505'
      ) {
        throw new ConflictException({
          message: 'This payment reference was already used',
          code: ErrorCode.PAYMENT_REF_ALREADY_USED,
        });
      }
      throw error;
    }
    try {
      const result = await this.tx.send(actor.keyIndex, 'OrderBook', (c) =>
        c.recordPayout.populateTransaction(tradeId, refHash, payout),
      );
      await this.applier.apply(result);
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.trades.update(
          { id: tradeId, payoutRefHash: refHash, paidOutAt: IsNull() },
          {
            payoutAmount: null,
            payoutBankAccountId: null,
            payoutRefEnc: null,
            payoutRefHash: null,
            paidOutById: null,
          },
        );
      }
      throw error;
    }
    await this.notify([trade.sellerId], {
      category: NotificationCategory.OUTCOME,
      kind: NotificationKind.PAYOUT_PAID,
      title: `WeGro paid you ৳${poishaToTaka(final)} for trade #${tradeId}`,
      params: { tradeId: String(tradeId), amount: poishaToTaka(final) },
      subject: { type: 'trade', id: tradeId },
      key: `payout:${tradeId}:paid`,
    });
    return this.forTrade(actor, tradeId);
  }

  // --- Internals ---

  /**
   * The payout as the ledger fingerprints it: HMAC-SHA256 with the
   * backend's secret over the trade, the amount paid and the reference, so
   * neither can be guessed back from the ledger.
   */
  private payoutHash(tradeId: number, amount: bigint, ref: string): string {
    return `0x${createHmac('sha256', this.paymentRefSecret)
      .update(`payout:${tradeId}:${amount}:${ref}`)
      .digest('hex')}`;
  }

  /** A paid trade the actor may see the payout of; anything else is not found. */
  private async paidTrade(actor: AuthUser, tradeId: number): Promise<Trade> {
    const trade = await this.trades.findOneBy({ id: tradeId });
    if (
      !trade ||
      trade.sellerId === WEGRO_LENDER_ID ||
      (!SEES_PAYOUTS.has(actor.role) &&
        trade.sellerId !== actor.id &&
        trade.sellerId !== (await lenderSeenBy(this.trades.manager, actor)))
    ) {
      throw new NotFoundException({
        message: 'Trade not found',
        code: ErrorCode.TRADE_NOT_FOUND,
      });
    }
    if (trade.status !== TradeStatus.PAID) {
      throw new ConflictException({
        message:
          'The buyer’s payment is not confirmed yet: nothing is due to the seller',
        code: ErrorCode.PAYOUT_NOT_DUE,
      });
    }
    return trade;
  }

  /** A paid trade whose seller is still to be paid. */
  private async unpaidOut(actor: AuthUser, tradeId: number): Promise<Trade> {
    const trade = await this.paidTrade(actor, tradeId);
    if (trade.paidOutAt || trade.payoutHash) {
      throw new ConflictException({
        message: 'The seller is already paid for this trade',
        code: ErrorCode.PAYOUT_ALREADY_PAID,
      });
    }
    return trade;
  }

  private async figures(trade: Trade): Promise<Figures> {
    const [row]: Array<{ total: string | null }> = await this.costs.query(
      'SELECT SUM("amount")::text AS total FROM "trade_costs" WHERE "trade_id" = $1',
      [trade.id],
    );
    return figuresOf(trade, BigInt(row?.total ?? 0));
  }

  private async dtos(actor: AuthUser, rows: Trade[]): Promise<PayoutDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [costs, products] = await Promise.all([
      this.costs.find({
        where: { tradeId: In(ids) },
        order: { createdAt: 'ASC', id: 'ASC' },
      }),
      this.products.findBy({
        code: In([...new Set(rows.map((r) => r.productCode))]),
      }),
    ]);
    const names = await this.people.names([
      ...rows.flatMap((r) => [r.sellerId, r.paidOutById ?? r.sellerId]),
      ...costs.map((c) => c.addedById),
    ]);
    // A partner bank selling crop it claimed: named as the bank.
    const banks = await this.trades.manager.find(Lender, {
      where: { id: In([...new Set(rows.map((r) => r.sellerId))]) },
      select: { id: true, name: true },
    });
    for (const b of banks) names.set(b.id, b.name);
    const productOf = new Map(products.map((p) => [p.code, p]));
    const office = SEES_PAYOUTS.has(actor.role);
    return Promise.all(
      rows.map(async (t) => {
        const own = costs.filter((c) => c.tradeId === t.id);
        const f = figuresOf(
          t,
          own.reduce((sum, c) => sum + c.amount, 0n),
        );
        const product = productOf.get(t.productCode)!;
        const paid = !!t.paidOutAt;
        const account = paid
          ? t.payoutBankAccountId
            ? await this.bankAccounts.accountById(actor, t.payoutBankAccountId)
            : null
          : await this.bankAccounts.verifiedOf(actor, t.sellerId);
        return {
          tradeId: t.id,
          product: {
            code: product.code,
            name: product.name,
            nameBn: product.nameBn,
          },
          quantity: t.quantity,
          seller: { id: t.sellerId, fullName: names.get(t.sellerId) ?? '' },
          realizedAt: t.paidAt!,
          realized: poishaToTaka(f.realized),
          commissionBps: t.commissionBps ?? 0,
          commission: poishaToTaka(f.commission),
          costs: own.map((c) => ({
            id: c.id,
            description: c.description,
            amount: poishaToTaka(c.amount),
            addedBy: {
              id: c.addedById,
              fullName: names.get(c.addedById) ?? '',
            },
            addedAt: c.createdAt,
          })),
          costsTotal: poishaToTaka(f.costs),
          // Once paid, what was paid.
          finalPayable: poishaToTaka(
            paid && t.payoutAmount !== null ? t.payoutAmount : f.final,
          ),
          status: paid ? 'paid' : 'to_pay',
          bankAccount: account,
          paidOutAt: t.paidOutAt,
          paidOutBy:
            paid && t.paidOutById
              ? { id: t.paidOutById, fullName: names.get(t.paidOutById) ?? '' }
              : null,
          ...(office && {
            reference: t.payoutRefEnc
              ? this.crypto.decrypt(t.payoutRefEnc, refContext(t.id))
              : null,
          }),
        };
      }),
    );
  }

  private async notify(to: string[], note: Note): Promise<void> {
    try {
      await this.writer.send(this.dataSource.manager, to, note);
    } catch (error) {
      this.logger.error(
        `Notification ${note.kind} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** A paid trade's payout: the commission at its realized rate, then the costs. */
export function figuresOf(trade: Trade, costs: bigint): Figures {
  const realized = trade.total;
  const commission = shareOf(realized, trade.commissionBps ?? 0);
  return {
    realized,
    commission,
    costs,
    final: realized - commission - costs,
  };
}

function commissionDto(bps: number): CommissionDto {
  return { percent: (bps / 100).toFixed(2), basisPoints: bps };
}

function normaliseRef(ref: string): string {
  try {
    return normalisePaymentRef(ref);
  } catch (error) {
    throw new UnprocessableEntityException({
      message: (error as Error).message,
      code: ErrorCode.PAYMENT_REF_INVALID,
    });
  }
}

const refContext = (tradeId: number) => `trades.payout_ref:${tradeId}`;
