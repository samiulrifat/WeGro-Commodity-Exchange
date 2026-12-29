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
import { uuidToBytes32 } from '../../blockchain/utils/ids';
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
import type { AddTradeCostDto } from '../payouts/dto/payouts.dto';
import { Product } from '../products/entities/product.entity';
import { PeopleNames } from '../users/people-names';
import { PersonSearch } from '../users/person-search';
import { Role } from '../users/roles';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import type {
  ListSettlementPayoutsQueryDto,
  SettlementPayoutDto,
} from './dto/settlements.dto';
import { LoanSettlement } from './entities/loan-settlement.entity';
import { SettlementCost } from './entities/settlement-cost.entity';
import { SettlementStatus } from './loans.enums';

/** Who sees every seller's settlement payouts: those who pay sellers or check the books. */
const SEES_PAYOUTS: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);

/** A settlement with something over for the seller. */
const OVER = `s.status = 'settled' AND s.extra > 0`;

/**
 * Settlement Payouts, kept apart from trades' payouts. A confirmed Loan
 * Settlement whose crop taken was worth more than WeGro's commission and
 * the loan leaves the rest to the seller: Accounts adds any Other Costs
 * and pays the Final Payable into the seller's verified bank account
 * outside the ledger. The ledger then records it once, only as a keyed
 * fingerprint of its amount and reference.
 */
@Injectable()
export class SettlementPayoutsService {
  private readonly logger = new Logger(SettlementPayoutsService.name);
  private readonly paymentRefSecret: string;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    private readonly dataSource: DataSource,
    @InjectRepository(LoanSettlement)
    private readonly settlements: Repository<LoanSettlement>,
    @InjectRepository(SettlementCost)
    private readonly costs: Repository<SettlementCost>,
    @InjectRepository(WarehouseReceipt)
    private readonly receipts: Repository<WarehouseReceipt>,
    @InjectRepository(WarehouseSite)
    private readonly sites: Repository<WarehouseSite>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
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

  /** Still to pay (longest waiting first) or paid (latest first); searchable by seller. */
  async list(
    actor: AuthUser,
    q: ListSettlementPayoutsQueryDto,
  ): Promise<Paginated<SettlementPayoutDto>> {
    const paid = q.tab === 'paid';
    const qb = this.settlements
      .createQueryBuilder('s')
      .where(OVER)
      .andWhere(paid ? 's.paid_out_at IS NOT NULL' : 's.paid_out_at IS NULL');
    this.search.apply(qb, 's.seller_id', q.q);
    const [rows, total] = await qb
      .orderBy(paid ? 's.paid_out_at' : 's.decided_at', paid ? 'DESC' : 'ASC')
      .addOrderBy('s.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(actor, rows), total, q);
  }

  /** One settlement's payout: for its seller and payment staff. */
  async one(actor: AuthUser, id: string): Promise<SettlementPayoutDto> {
    return (await this.dtos(actor, [await this.due(actor, id)]))[0]!;
  }

  /** Accounts adds an Other Cost while the seller is still to be paid; something must be left to pay. */
  async addCost(
    actor: AuthUser,
    id: string,
    dto: AddTradeCostDto,
  ): Promise<SettlementPayoutDto> {
    const row = await this.unpaid(actor, id);
    const amount = takaToPoisha(dto.amount);
    const final = row.extra! - (await this.costsOf(id));
    if (amount >= final) {
      throw new UnprocessableEntityException({
        message: `Other Costs must leave something to pay: at most ${poishaToTaka(final - 1n)} more`,
        code: ErrorCode.PAYOUT_COSTS_TOO_HIGH,
        details: { most: poishaToTaka(final - 1n) },
      });
    }
    await this.costs.insert({
      settlementId: id,
      description: dto.description,
      amount,
      addedById: actor.id,
    });
    await this.notify([row.sellerId], {
      category: NotificationCategory.OUTCOME,
      kind: NotificationKind.SETTLEMENT_COST_ADDED,
      title: `A cost of ৳${poishaToTaka(amount)} comes off what is over from your loan settlement`,
      body: dto.description,
      params: { amount: poishaToTaka(amount), description: dto.description },
      subject: { type: 'receipt', id: row.receiptId },
      key: `settlement:${id}:cost:${Date.now()}`,
    });
    return this.one(actor, id);
  }

  /** Accounts takes an Other Cost back off, while the seller is still to be paid. */
  async removeCost(
    actor: AuthUser,
    id: string,
    costId: string,
  ): Promise<SettlementPayoutDto> {
    await this.unpaid(actor, id);
    const removed = await this.costs.delete({ id: costId, settlementId: id });
    if (!removed.affected) {
      throw new NotFoundException({
        message: 'This cost could not be found',
        code: ErrorCode.SETTLEMENT_COST_NOT_FOUND,
      });
    }
    return this.one(actor, id);
  }

  /**
   * Accounts paid the seller's Final Payable into their verified bank
   * account: the reference is kept encrypted, one payout in flight per
   * settlement; the ledger gets its keyed hash and the payout's fingerprint.
   */
  async pay(
    actor: AuthUser,
    id: string,
    reference: string,
  ): Promise<SettlementPayoutDto> {
    const row = await this.unpaid(actor, id);
    const account = await this.bankAccounts.verifiedOf(actor, row.sellerId);
    if (!account) {
      throw new UnprocessableEntityException({
        message: 'The seller has no verified bank account to pay into yet',
        code: ErrorCode.SELLER_NO_BANK_ACCOUNT,
      });
    }
    const ref = normaliseRef(reference);
    const refHash = hashPaymentRef(ref, this.paymentRefSecret);
    const final = row.extra! - (await this.costsOf(id));
    const payout = this.payoutHash(id, final, ref);
    try {
      const claimed = await this.settlements
        .createQueryBuilder()
        .update()
        .set({
          payoutAmount: final,
          payoutBankAccountId: account.id,
          payoutRefEnc: this.crypto.encrypt(ref, refContext(id)),
          payoutRefHash: refHash,
          paidOutById: actor.id,
        })
        .where("id = :id AND status = 'settled' AND paid_out_at IS NULL", {
          id,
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
      const result = await this.tx.send(actor.keyIndex, 'LoanBook', (c) =>
        c.recordSettlementPayout.populateTransaction(
          uuidToBytes32(id),
          refHash,
          payout,
        ),
      );
      await this.applier.apply(result);
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.settlements.update(
          { id, payoutRefHash: refHash, paidOutAt: IsNull() },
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
    await this.notify([row.sellerId], {
      category: NotificationCategory.OUTCOME,
      kind: NotificationKind.SETTLEMENT_PAID_OUT,
      title: `WeGro paid you ৳${poishaToTaka(final)}, what was over from your loan settlement`,
      params: { amount: poishaToTaka(final) },
      subject: { type: 'receipt', id: row.receiptId },
      key: `settlement:${id}:paid-out`,
    });
    return this.one(actor, id);
  }

  // --- Internals ---

  /**
   * The payout as the ledger fingerprints it: HMAC-SHA256 with the
   * backend's secret over the settlement, the amount paid and the
   * reference, so neither can be guessed back from the ledger.
   */
  private payoutHash(id: string, amount: bigint, ref: string): string {
    return `0x${createHmac('sha256', this.paymentRefSecret)
      .update(`settlement-payout:${id}:${amount}:${ref}`)
      .digest('hex')}`;
  }

  /** A settlement with something over that the actor may see; anything else is not found. */
  private async due(actor: AuthUser, id: string): Promise<LoanSettlement> {
    const row = await this.settlements.findOneBy({ id });
    if (
      !row ||
      (!SEES_PAYOUTS.has(actor.role) && row.sellerId !== actor.id) ||
      row.status !== SettlementStatus.SETTLED ||
      !row.extra
    ) {
      throw new NotFoundException({
        message: 'Nothing is over for the seller from this settlement',
        code: ErrorCode.SETTLEMENT_NO_PAYOUT,
      });
    }
    return row;
  }

  /** One whose seller is still to be paid. */
  private async unpaid(actor: AuthUser, id: string): Promise<LoanSettlement> {
    const row = await this.due(actor, id);
    if (row.paidOutAt || row.payoutHash) {
      throw new ConflictException({
        message: 'The seller is already paid for this settlement',
        code: ErrorCode.PAYOUT_ALREADY_PAID,
      });
    }
    return row;
  }

  private async costsOf(id: string): Promise<bigint> {
    const [row]: Array<{ total: string | null }> = await this.costs.query(
      'SELECT SUM("amount")::text AS total FROM "settlement_costs" WHERE "settlement_id" = $1',
      [id],
    );
    return BigInt(row?.total ?? 0);
  }

  private async dtos(
    actor: AuthUser,
    rows: LoanSettlement[],
  ): Promise<SettlementPayoutDto[]> {
    if (rows.length === 0) return [];
    const [costs, receipts] = await Promise.all([
      this.costs.find({
        where: { settlementId: In(rows.map((r) => r.id)) },
        order: { createdAt: 'ASC', id: 'ASC' },
      }),
      this.receipts.findBy({
        id: In([...new Set(rows.map((r) => r.receiptId))]),
      }),
    ]);
    const [products, sites, names] = await Promise.all([
      this.products.findBy({
        code: In([...new Set(receipts.map((r) => r.productCode ?? ''))]),
      }),
      this.sites.findBy({
        id: In([...new Set(receipts.map((r) => r.siteId))]),
      }),
      this.people.names([
        ...rows.flatMap((r) => [r.sellerId, r.paidOutById ?? r.sellerId]),
        ...costs.map((c) => c.addedById),
      ]),
    ]);
    const receiptOf = new Map(receipts.map((r) => [r.id, r]));
    const productOf = new Map(products.map((p) => [p.code, p]));
    const siteOf = new Map(sites.map((s) => [s.id, s]));
    const office = SEES_PAYOUTS.has(actor.role);
    const person = (id: string) => ({ id, fullName: names.get(id) ?? '' });
    return Promise.all(
      rows.map(async (s) => {
        const own = costs.filter((c) => c.settlementId === s.id);
        const costsTotal = own.reduce((sum, c) => sum + c.amount, 0n);
        const r = receiptOf.get(s.receiptId)!;
        const product = productOf.get(r.productCode ?? '');
        const paid = !!s.paidOutAt;
        const worth = BigInt(s.quantityTaken!) * s.pricePerKg!;
        const account = paid
          ? s.payoutBankAccountId
            ? await this.bankAccounts.accountById(actor, s.payoutBankAccountId)
            : null
          : await this.bankAccounts.verifiedOf(actor, s.sellerId);
        return {
          settlementId: s.id,
          receipt: {
            id: r.id,
            product: {
              code: product?.code ?? r.produceCode,
              name: product?.name ?? r.produceCode,
              nameBn: product?.nameBn,
            },
            kg: r.quantity,
            unitKg: r.unitKg,
            site: siteOf.get(r.siteId)?.name ?? '',
          },
          seller: person(s.sellerId),
          settledAt: s.decidedAt!,
          quantityTaken: s.quantityTaken!,
          pricePerKg: poishaToTaka(s.pricePerKg!),
          worth: poishaToTaka(worth),
          commissionBps: s.commissionBps ?? 0,
          commission: poishaToTaka(s.commission ?? 0n),
          amountOwed: poishaToTaka(s.amountOwed!),
          extra: poishaToTaka(s.extra!),
          costs: own.map((c) => ({
            id: c.id,
            description: c.description,
            amount: poishaToTaka(c.amount),
            addedBy: person(c.addedById),
            addedAt: c.createdAt,
          })),
          costsTotal: poishaToTaka(costsTotal),
          // Once paid, what was paid.
          finalPayable: poishaToTaka(
            paid && s.payoutAmount !== null
              ? s.payoutAmount
              : s.extra! - costsTotal,
          ),
          status: paid ? ('paid' as const) : ('to_pay' as const),
          bankAccount: account,
          paidOutAt: s.paidOutAt,
          paidOutBy: paid && s.paidOutById ? person(s.paidOutById) : null,
          ...(office && {
            reference: s.payoutRefEnc
              ? this.crypto.decrypt(s.payoutRefEnc, refContext(s.id))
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

export const refContext = (settlementId: string) =>
  `loan_settlements.payout_ref:${settlementId}`;
