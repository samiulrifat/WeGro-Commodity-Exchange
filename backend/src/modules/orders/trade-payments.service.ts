import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { KeyService } from '../../blockchain/keys/key.service';
import {
  type TxResult,
  TransactionService,
} from '../../blockchain/tx/transaction.service';
import {
  hashPaymentRef,
  normalisePaymentRef,
} from '../../blockchain/utils/payment-ref';
import { IdentityCryptoService } from '../../common/crypto/identity-crypto.service';
import { ErrorCode } from '../../common/errors/error-code';
import type { EnvironmentVariables } from '../../config/env.validation';
import type { AuthUser } from '../auth/auth-user';
import type { TradeDto } from './dto/orders.dto';
import { Trade } from './entities/trade.entity';
import { TradeStatus } from './orders.enums';
import { OrdersService } from './orders.service';

/**
 * Paying for trades. A match is a trade waiting for the buyer's payment,
 * its kilograms held on the seller's receipt: the buyer pays WeGro within
 * 5 days, and Accounts confirms it with the bank's reference (directly, or
 * by accepting the buyer's proofs). Only then does the buyer get a receipt
 * of their own, and the trade's price count. While a proof is under review
 * the clock stands still. Unpaid past the deadline, the job ends it and
 * the kilograms go back to the seller.
 */
@Injectable()
export class TradePaymentsService {
  private readonly paymentRefSecret: string;

  constructor(
    @InjectRepository(Trade) private readonly trades: Repository<Trade>,
    private readonly orders: OrdersService,
    private readonly clock: ChainClock,
    private readonly crypto: IdentityCryptoService,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.paymentRefSecret = config.get('PAYMENT_REF_SECRET', { infer: true });
  }

  /**
   * Accounts' own confirmation from the bank statement, for a buyer who
   * sent no proof in the app: once there are proofs (under review or
   * accepted), they decide the payment instead.
   */
  async confirmDirect(
    actor: AuthUser,
    id: number,
    reference: string,
  ): Promise<TradeDto> {
    const proofs: unknown[] = await this.trades.query(
      `SELECT 1 FROM trade_proofs
        WHERE trade_id = $1 AND status IN ('pending', 'accepted') LIMIT 1`,
      [id],
    );
    if (proofs.length) {
      throw new ConflictException({
        message: 'This trade has payment proofs: review them instead',
        code: ErrorCode.TRADE_PROOFS_TO_REVIEW,
      });
    }
    return this.confirm(actor, id, reference);
  }

  /**
   * Accounts saw the buyer pay, before the deadline (or at any time while
   * the clock stands for a proof under review). The reference is saved
   * encrypted first, with only one confirmation in flight per trade; the
   * ledger gets its keyed hash and refuses to accept one twice.
   */
  async confirm(
    actor: AuthUser,
    id: number,
    reference: string,
  ): Promise<TradeDto> {
    const ref = normalisePaymentRef(reference);
    const hash = hashPaymentRef(ref, this.paymentRefSecret);
    const trade = await this.trades.findOneBy({ id });
    if (!trade) {
      throw new NotFoundException({
        message: 'Trade not found',
        code: ErrorCode.TRADE_NOT_FOUND,
      });
    }
    if (trade.status !== TradeStatus.AWAITING_PAYMENT) {
      throw new ConflictException({
        message: `This trade is ${trade.status}: it no longer waits for payment`,
        code: ErrorCode.TRADE_NOT_AWAITING_PAYMENT,
        details: { status: trade.status },
      });
    }
    if (
      trade.pausedRemaining === null &&
      trade.dueAt <= (await this.clock.now())
    ) {
      throw new ConflictException({
        message: 'The payment deadline for this trade has passed',
        code: ErrorCode.PAYMENT_OVERDUE,
      });
    }
    try {
      const saved = await this.trades
        .createQueryBuilder()
        .update()
        .set({
          paymentRefEnc: this.crypto.encrypt(ref, refContext(id)),
          paymentRefHash: hash,
          paidConfirmedById: actor.id,
        })
        .where("id = :id AND status = 'awaiting_payment'", { id })
        .andWhere('(payment_ref_hash IS NULL OR payment_ref_hash = :hash)', {
          hash,
        })
        .execute();
      if (saved.affected !== 1) {
        throw new ConflictException({
          message: "This trade's payment is already being confirmed",
          code: ErrorCode.TRADE_CONFIRMING,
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
        c.confirmPayment.populateTransaction(id, hash),
      );
      await this.applier.apply(result);
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.trades.update(
          {
            id,
            paymentRefHash: hash,
            status: TradeStatus.AWAITING_PAYMENT,
          },
          {
            paymentRefEnc: null,
            paymentRefHash: null,
            paidConfirmedById: null,
          },
        );
      }
      throw error;
    }
    return this.orders.trade(actor, id);
  }

  /** Stops the trade's clock while a proof is under review, signed by `actor`. */
  async pause(actor: AuthUser, id: number): Promise<void> {
    const result = await this.tx.send(actor.keyIndex, 'OrderBook', (c) =>
      c.pausePaymentClock.populateTransaction(id),
    );
    await this.applier.apply(result);
  }

  /** Accounts runs the clock on once nothing is under review. */
  async resume(actor: AuthUser, id: number): Promise<void> {
    const result = await this.tx.send(actor.keyIndex, 'OrderBook', (c) =>
      c.resumePaymentClock.populateTransaction(id),
    );
    await this.applier.apply(result);
  }

  /** Ends a trade left unpaid past its deadline, as the platform (anyone may). */
  expire(id: number): Promise<TxResult> {
    return this.tx.send(KeyService.OPERATOR_INDEX, 'OrderBook', (c) =>
      c.expireTrade.populateTransaction(id),
    );
  }
}

/** What a trade's payment reference is encrypted under. */
function refContext(id: number): string {
  return `trades:${id}:payment_ref`;
}
