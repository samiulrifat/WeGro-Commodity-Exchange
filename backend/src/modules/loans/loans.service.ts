import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { ContractTransaction } from 'ethers';
import {
  Brackets,
  DataSource,
  In,
  QueryFailedError,
  Repository,
  type SelectQueryBuilder,
} from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import type { LoanBook } from '../../blockchain/generated';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { fingerprint } from '../../blockchain/utils/fingerprint';
import { uuidToBytes32 } from '../../blockchain/utils/ids';
import { poishaToTaka, takaToPoisha } from '../../blockchain/utils/money';
import {
  hashPaymentRef,
  normalisePaymentRef,
} from '../../blockchain/utils/payment-ref';
import { IdentityCryptoService } from '../../common/crypto/identity-crypto.service';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import { searchWords, wordPattern } from '../../common/search/words';
import { bdDate, bdDayEnd, bdDayStart } from '../../common/time/bd-dates';
import type { EnvironmentVariables } from '../../config/env.validation';
import type { AuthUser } from '../auth/auth-user';
import { Lender, LenderKind } from '../lenders/entities/lender.entity';
import {
  NotificationCategory,
  NotificationKind,
} from '../notifications/notification.enums';
import {
  type Note,
  NotificationWriter,
} from '../notifications/notification-writer';
import { Product } from '../products/entities/product.entity';
import { PersonalDetails } from '../users/entities/personal-details.entity';
import { User } from '../users/entities/user.entity';
import { PeopleNames } from '../users/people-names';
import { PersonalDetailsCodec } from '../users/personal-details.codec';
import { PersonSearch } from '../users/person-search';
import { actsAs, Role } from '../users/roles';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import { ReceiptPurpose, ReceiptStatus } from '../warehouse/warehouse.enums';
import type {
  ApplyLoanDto,
  ApproveLoanDto,
  ListLoansQueryDto,
  LoanDto,
  LoanLenderDto,
} from './dto/loans.dto';
import { Loan } from './entities/loan.entity';
import { LoanStatus, OPEN_LOAN, TAB_STATUSES } from './loans.enums';

/** Who sees every loan: the super admin and the office. */
const SEES_ALL: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);
/** Office people who see borrowers' details and payment references; not auditors. */
const SEES_DETAILS: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
]);

/** Simple interest for `days` at `rateBps` a year, to the nearest poisha. */
export function simpleInterest(
  amount: bigint,
  rateBps: number,
  days: number,
): bigint {
  const den = 10_000n * 365n;
  return (
    (amount * BigInt(rateBps) * BigInt(Math.max(days, 0)) + den / 2n) / den
  );
}

/** Whole days from one calendar day to another. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((bdDayStart(to) - bdDayStart(from)) / 86_400);

/**
 * Loans against warehouse receipts. A seller applies to WeGro or a partner
 * bank with a New Loan receipt; the ledger holds the receipt while the
 * application waits and while the loan runs. The bank's staff (Accounts for
 * WeGro) approve or decline it; the money is paid and repaid outside the
 * exchange. Repaid, the receipt is For Sale again; not repaid by its due
 * date, the lender may take the whole receipt.
 */
@Injectable()
export class LoansService {
  private readonly logger = new Logger(LoansService.name);
  private readonly paymentRefSecret: string;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    private readonly dataSource: DataSource,
    @InjectRepository(Loan) private readonly loans: Repository<Loan>,
    @InjectRepository(Lender) private readonly lenders: Repository<Lender>,
    @InjectRepository(WarehouseReceipt)
    private readonly receipts: Repository<WarehouseReceipt>,
    @InjectRepository(WarehouseSite)
    private readonly sites: Repository<WarehouseSite>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(PersonalDetails)
    private readonly details: Repository<PersonalDetails>,
    private readonly codec: PersonalDetailsCodec,
    private readonly crypto: IdentityCryptoService,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
    private readonly clock: ChainClock,
    private readonly people: PeopleNames,
    private readonly search: PersonSearch,
    private readonly writer: NotificationWriter,
  ) {
    this.paymentRefSecret = config.get('PAYMENT_REF_SECRET', { infer: true });
  }

  // --- Reading ---

  /**
   * The office sees every loan; a bank's staff their bank's; a seller their
   * own. Newest first, by tab; searched by the borrower.
   */
  async list(
    actor: AuthUser,
    q: ListLoansQueryDto,
  ): Promise<Paginated<LoanDto>> {
    const qb = this.loans.createQueryBuilder('l');
    if (q.receiptId) {
      qb.where('l.receipt_id = :receipt', {
        receipt: q.receiptId.toLowerCase(),
      });
    } else {
      qb.where('l.status IN (:...statuses)', {
        statuses: TAB_STATUSES[q.tab],
      });
    }
    if (SEES_ALL.has(actor.role)) {
      if (q.lenderId)
        qb.andWhere('l.lender_id = :lender', { lender: q.lenderId });
    } else if (actor.role === Role.LENDER) {
      qb.andWhere('l.lender_id = :lender', {
        lender:
          (await this.lenderOf(actor)) ??
          '00000000-0000-0000-0000-000000000000',
      });
    } else {
      qb.andWhere('l.borrower_id = :me', { me: actor.id });
    }
    this.searchFor(qb, q.q);
    const [rows, total] = await qb
      .orderBy('l.created_at', 'DESC')
      .addOrderBy('l.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(actor, rows), total, q);
  }

  /**
   * The borrower (mobile number, NID or words of the name), or words of the
   * lender's or the crop's name, in either language.
   */
  private searchFor(qb: SelectQueryBuilder<Loan>, q: string | undefined): void {
    const words = searchWords(q);
    if (words.length === 0) return;
    const person = this.search.condition('l.borrower_id', q);
    const named = words.map((w, i) => {
      qb.setParameter(`lw${i}`, wordPattern(w));
      return `(EXISTS (SELECT 1 FROM lenders k WHERE k.id = l.lender_id
                 AND (k.name ~* :lw${i} OR k.name_bn ~* :lw${i}))
            OR EXISTS (SELECT 1 FROM warehouse_receipts r JOIN products p ON p.code = r.product_code
                 WHERE r.id = l.receipt_id AND (p.name ~* :lw${i} OR p.name_bn ~* :lw${i})))`;
    });
    qb.andWhere(
      new Brackets((b) => {
        b.where(named.join(' AND '));
        if (person) b.orWhere(person.sql, person.params);
      }),
    );
  }

  async one(actor: AuthUser, id: string): Promise<LoanDto> {
    const loan = await this.seen(actor, id);
    return (await this.dtos(actor, [loan]))[0]!;
  }

  // --- The seller ---

  /** The lenders taking applications: WeGro first, then the banks by name. */
  async openLenders(): Promise<LoanLenderDto[]> {
    const rows = await this.lenders.find({
      where: { active: true, onLedger: true },
      order: { name: 'ASC' },
    });
    return rows
      .sort(
        (a, b) =>
          Number(b.kind === LenderKind.WEGRO) -
          Number(a.kind === LenderKind.WEGRO),
      )
      .map((l) => ({ id: l.id, kind: l.kind, name: l.name, nameBn: l.nameBn }));
  }

  /** Applies for a loan against a New Loan receipt of the seller's. */
  async apply(actor: AuthUser, dto: ApplyLoanDto): Promise<LoanDto> {
    const receiptId = dto.receiptId.toLowerCase();
    const receipt = await this.receipts.findOneBy({ id: receiptId });
    if (!receipt || receipt.ownerId !== actor.id) {
      throw new NotFoundException({
        message: 'Receipt not found',
        code: ErrorCode.RECEIPT_NOT_FOUND,
      });
    }
    if (
      receipt.status !== ReceiptStatus.ISSUED ||
      receipt.purpose !== ReceiptPurpose.NEW_LOAN
    ) {
      throw new ConflictException({
        message:
          'Only an issued receipt chosen for a New Loan can be borrowed against',
        code: ErrorCode.LOAN_RECEIPT_NOT_NEW_LOAN,
        details: { status: receipt.status, purpose: receipt.purpose },
      });
    }
    await this.noOpenLoan(receiptId);
    const lender = await this.lenders.findOneBy({ id: dto.lenderId });
    if (!lender) {
      throw new NotFoundException({
        message: 'This lender could not be found',
        code: ErrorCode.LENDER_NOT_FOUND,
      });
    }
    if (!lender.active || !lender.onLedger) {
      throw new ConflictException({
        message: 'This lender is not taking new loan applications',
        code: ErrorCode.LOAN_LENDER_INACTIVE,
      });
    }
    const row = this.loans.create({
      id: randomUUID(),
      receiptId,
      borrowerId: actor.id,
      lenderId: lender.id,
      amountAsked: takaToPoisha(dto.amount),
      termMonths: dto.termMonths,
      note: dto.note || null,
      status: LoanStatus.SUBMITTED,
    });
    row.detailsHash = applicationFingerprint(row);
    await this.loans.insert(row);
    try {
      await this.send(actor, (c) =>
        c.applyForLoan.populateTransaction(
          uuidToBytes32(row.id),
          receiptId,
          uuidToBytes32(lender.id),
          row.detailsHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.loans.delete({ id: row.id });
      }
      throw error;
    }
    const loan = await this.loans.findOneByOrFail({ id: row.id });
    await this.notify(await this.lenderSidePeople(lender.id, [actor.id]), {
      category: NotificationCategory.ACTION,
      kind: NotificationKind.LOAN_APPLIED,
      title: `A seller applied for a loan of ৳${poishaToTaka(loan.amountAsked)}`,
      params: {
        amount: poishaToTaka(loan.amountAsked),
        termMonths: loan.termMonths,
      },
      subject: { type: 'loan', id: loan.id },
      key: `loan:${loan.id}:applied`,
    });
    return this.one(actor, loan.id);
  }

  /** The seller takes back an application still waiting. */
  async withdraw(actor: AuthUser, id: string): Promise<LoanDto> {
    const loan = await this.seen(actor, id);
    if (loan.borrowerId !== actor.id) {
      throw new ForbiddenException({
        message: 'Only the seller who applied can withdraw an application',
        code: ErrorCode.LOAN_NOT_BORROWER,
      });
    }
    inStatus(loan, LoanStatus.APPLIED);
    await this.send(actor, (c) =>
      c.withdrawLoan.populateTransaction(uuidToBytes32(id)),
    );
    await this.tell(actor, loan, NotificationKind.LOAN_WITHDRAWN, 'withdrawn', [
      ...(await this.lenderSidePeople(loan.lenderId, [])),
    ]);
    return this.one(actor, id);
  }

  // --- The lender ---

  /** Declines a waiting application, with the reason the seller is told. */
  async decline(actor: AuthUser, id: string, reason: string): Promise<LoanDto> {
    const loan = await this.decidable(actor, id);
    await this.claim(id, actor, { declineReason: reason });
    try {
      await this.send(actor, (c) =>
        c.declineLoan.populateTransaction(
          uuidToBytes32(id),
          fingerprint('lending.decline', { v: 1, loanId: id, reason }),
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) await this.unclaim(id);
      throw error;
    }
    await this.tell(
      actor,
      loan,
      NotificationKind.LOAN_DECLINED,
      'declined',
      [loan.borrowerId, ...(await this.lenderSidePeople(loan.lenderId, []))],
      { reason },
    );
    return this.one(actor, id);
  }

  /**
   * Approves a waiting application: the amount lent (paid to the seller
   * outside the exchange, its reference kept encrypted and used once), the
   * rate a year and the due date.
   */
  async approve(
    actor: AuthUser,
    id: string,
    dto: ApproveLoanDto,
  ): Promise<LoanDto> {
    const loan = await this.decidable(actor, id);
    const today = bdDate(await this.clock.now());
    if (dto.dueDate <= today) {
      throw new UnprocessableEntityException({
        message: 'The due date must be after today',
        code: ErrorCode.LOAN_DUE_DATE_PAST,
        details: { today },
      });
    }
    const amount = takaToPoisha(dto.amount);
    // Percent to two places is basis points, as taka to two places is poisha.
    const rateBps = Number(takaToPoisha(dto.ratePercent));
    const ref = normalisePaymentRef(dto.paymentReference);
    const paymentRefHash = hashPaymentRef(ref, this.paymentRefSecret);
    const termsHash = loanTermsFingerprint(
      { id, amount, rateBps, dueOn: dto.dueDate },
      paymentRefHash,
    );
    try {
      await this.claim(id, actor, {
        amount,
        rateBps,
        dueOn: dto.dueDate,
        termsHash,
        paymentRefEnc: this.crypto.encrypt(ref, refContext(id)),
        paymentRefHash,
      });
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
      await this.send(actor, (c) =>
        c.approveLoan.populateTransaction(
          uuidToBytes32(id),
          amount,
          rateBps,
          bdDayEnd(dto.dueDate),
          termsHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) await this.unclaim(id);
      throw error;
    }
    await this.tell(
      actor,
      loan,
      NotificationKind.LOAN_APPROVED,
      'approved',
      [loan.borrowerId, ...(await this.lenderSidePeople(loan.lenderId, []))],
      { amount: poishaToTaka(amount), dueOn: dto.dueDate },
    );
    return this.one(actor, id);
  }

  /** The lender was repaid: the receipt goes back to For Sale. */
  async markRepaid(actor: AuthUser, id: string): Promise<LoanDto> {
    const loan = await this.running(actor, id);
    await this.close(actor, loan, (c) =>
      c.markRepaid.populateTransaction(uuidToBytes32(id)),
    );
    await this.tell(actor, loan, NotificationKind.LOAN_REPAID, 'repaid', [
      loan.borrowerId,
      ...(await this.lenderSidePeople(loan.lenderId, [])),
    ]);
    return this.one(actor, id);
  }

  /** Not repaid by the end of its due date: the lender takes the whole receipt. */
  async claimDefault(actor: AuthUser, id: string): Promise<LoanDto> {
    const loan = await this.running(actor, id);
    if ((await this.clock.now()).getTime() / 1000 < bdDayEnd(loan.dueOn!)) {
      throw new ConflictException({
        message: 'A default can be claimed only after the due date has passed',
        code: ErrorCode.LOAN_NOT_DUE,
        details: { dueOn: loan.dueOn },
      });
    }
    await this.close(actor, loan, (c) =>
      c.claimDefault.populateTransaction(uuidToBytes32(id)),
    );
    await this.tell(actor, loan, NotificationKind.LOAN_DEFAULTED, 'defaulted', [
      loan.borrowerId,
      ...(await this.lenderSidePeople(loan.lenderId, [])),
    ]);
    return this.one(actor, id);
  }

  // --- Internals ---

  /** A loan the actor may see; anything else is not found. */
  private async seen(actor: AuthUser, id: string): Promise<Loan> {
    const loan = await this.loans.findOneBy({ id });
    if (
      !loan ||
      (!SEES_ALL.has(actor.role) &&
        loan.borrowerId !== actor.id &&
        (actor.role !== Role.LENDER ||
          (await this.lenderOf(actor)) !== loan.lenderId))
    ) {
      throw new NotFoundException({
        message: 'This loan could not be found',
        code: ErrorCode.LOAN_NOT_FOUND,
      });
    }
    return loan;
  }

  /** A loan the actor decides for its lender. */
  private async forLender(actor: AuthUser, id: string): Promise<Loan> {
    const loan = await this.seen(actor, id);
    if (!(await this.isLenderSide(actor, loan.lenderId))) {
      throw new ForbiddenException({
        message: 'Only the lender’s own staff decide its loans',
        code: ErrorCode.LOAN_NOT_LENDER_SIDE,
      });
    }
    return loan;
  }

  private async decidable(actor: AuthUser, id: string): Promise<Loan> {
    const loan = await this.forLender(actor, id);
    inStatus(loan, LoanStatus.APPLIED);
    return loan;
  }

  private async running(actor: AuthUser, id: string): Promise<Loan> {
    const loan = await this.forLender(actor, id);
    inStatus(loan, LoanStatus.ACTIVE);
    return loan;
  }

  /**
   * Takes the decision on a waiting application: one person at a time (the
   * same person may try again after a ledger hiccup).
   */
  private async claim(
    id: string,
    actor: AuthUser,
    values: Partial<Loan>,
  ): Promise<void> {
    const claimed = await this.loans
      .createQueryBuilder()
      .update()
      .set({ ...values, decidedById: actor.id })
      .where('id = :id AND status = :status', {
        id,
        status: LoanStatus.APPLIED,
      })
      .andWhere('(decided_by_id IS NULL OR decided_by_id = :me)', {
        me: actor.id,
      })
      .execute();
    if (claimed.affected !== 1) {
      throw new ConflictException({
        message: 'Someone else is deciding this application',
        code: ErrorCode.LOAN_DECIDING,
      });
    }
  }

  private async unclaim(id: string): Promise<void> {
    await this.loans.update(
      { id, status: LoanStatus.APPLIED },
      {
        decidedById: null,
        declineReason: null,
        amount: null,
        rateBps: null,
        dueOn: null,
        termsHash: null,
        paymentRefEnc: null,
        paymentRefHash: null,
      },
    );
  }

  private async close(
    actor: AuthUser,
    loan: Loan,
    build: (c: LoanBook) => Promise<ContractTransaction>,
  ): Promise<void> {
    await this.loans.update(
      { id: loan.id, status: LoanStatus.ACTIVE },
      { closedById: actor.id },
    );
    try {
      await this.send(actor, build);
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.loans.update(
          { id: loan.id, status: LoanStatus.ACTIVE },
          { closedById: null },
        );
      }
      throw error;
    }
  }

  private async noOpenLoan(receiptId: string): Promise<void> {
    if (await this.loans.existsBy({ receiptId, status: In([...OPEN_LOAN]) })) {
      throw new ConflictException({
        message: 'This receipt already has a loan or an application waiting',
        code: ErrorCode.LOAN_RECEIPT_TAKEN,
      });
    }
  }

  /** WeGro's loans are Accounts' (the super admin holds its power); a bank's, its staff's. */
  private async isLenderSide(
    actor: AuthUser,
    lenderId: string,
  ): Promise<boolean> {
    const lender = await this.lenders.findOneBy({ id: lenderId });
    if (lender?.kind === LenderKind.WEGRO)
      return actsAs(actor.role, Role.ACCOUNTS);
    return (
      actor.role === Role.LENDER && (await this.lenderOf(actor)) === lenderId
    );
  }

  private async lenderOf(actor: AuthUser): Promise<string | null> {
    if (actor.role !== Role.LENDER) return null;
    const me = await this.users.findOneBy({ id: actor.id });
    return me?.lenderId ?? null;
  }

  /** Who decides for a lender: its staff, or Accounts for WeGro. */
  private async lenderSidePeople(
    lenderId: string,
    except: string[],
  ): Promise<string[]> {
    const lender = await this.lenders.findOneBy({ id: lenderId });
    if (lender?.kind === LenderKind.WEGRO) {
      return this.writer.withRole(
        this.dataSource.manager,
        [Role.ACCOUNTS],
        except,
      );
    }
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM users
        WHERE lender_id = $1 AND status = 'verified'
          AND chain_state IN ('confirmed', 'operator')
          AND NOT (id = ANY($2::uuid[]))`,
      [lenderId, except],
    );
    return rows.map((r) => r.id);
  }

  /** Everyone connected to the loan is told what happened; the doer is left out. */
  private async tell(
    actor: AuthUser,
    loan: Loan,
    kind: NotificationKind,
    what: string,
    to: string[],
    params: Record<string, string> = {},
  ): Promise<void> {
    const lender = await this.lenders.findOneByOrFail({ id: loan.lenderId });
    await this.notify(
      to.filter((p) => p !== actor.id),
      {
        category: NotificationCategory.OUTCOME,
        kind,
        title: `Loan of ৳${poishaToTaka(loan.amountAsked)} from ${lender.name}: ${what}`,
        params: {
          lender: lender.name,
          lenderBn: lender.nameBn,
          amountAsked: poishaToTaka(loan.amountAsked),
          ...params,
        },
        subject: { type: 'loan', id: loan.id },
        key: `loan:${loan.id}:${what}`,
      },
    );
  }

  private async send(
    actor: AuthUser,
    build: (c: LoanBook) => Promise<ContractTransaction>,
  ): Promise<void> {
    const result = await this.tx.send(actor.keyIndex, 'LoanBook', build);
    await this.applier.apply(result);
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

  private async dtos(actor: AuthUser, rows: Loan[]): Promise<LoanDto[]> {
    if (rows.length === 0) return [];
    const [receipts, lenders, now, myLender] = await Promise.all([
      this.receipts.findBy({
        id: In([...new Set(rows.map((r) => r.receiptId))]),
      }),
      this.lenders.findBy({
        id: In([...new Set(rows.map((r) => r.lenderId))]),
      }),
      this.clock.now(),
      this.lenderOf(actor),
    ]);
    const [products, sites] = await Promise.all([
      this.products.findBy({
        code: In([...new Set(receipts.map((r) => r.productCode ?? ''))]),
      }),
      this.sites.findBy({
        id: In([...new Set(receipts.map((r) => r.siteId))]),
      }),
    ]);
    const receiptOf = new Map(receipts.map((r) => [r.id, r]));
    const lenderOf = new Map(lenders.map((l) => [l.id, l]));
    const productOf = new Map(products.map((p) => [p.code, p]));
    const siteOf = new Map(sites.map((s) => [s.id, s]));
    const sideOf = (l: Lender) =>
      l.kind === LenderKind.WEGRO
        ? actsAs(actor.role, Role.ACCOUNTS)
        : actor.role === Role.LENDER && myLender === l.id;
    // Borrowers' ID details for the lender's side and the office (not auditors).
    const seesDetails = (l: Lender) =>
      sideOf(l) || SEES_DETAILS.has(actor.role);
    const detailed = rows.filter((r) => seesDetails(lenderOf.get(r.lenderId)!));
    const details = detailed.length
      ? await this.details.findBy({
          userId: In([...new Set(detailed.map((r) => r.borrowerId))]),
        })
      : [];
    const plainOf = new Map(details.map((d) => [d.userId, this.codec.open(d)]));
    const names = await this.people.names(
      rows.flatMap((r) =>
        [r.borrowerId, r.decidedById, r.closedById].filter(
          (x): x is string => !!x,
        ),
      ),
    );
    const person = (id: string | null) =>
      id ? { id, fullName: names.get(id) ?? '' } : null;
    return rows.map((l) => {
      const receipt = receiptOf.get(l.receiptId)!;
      const lender = lenderOf.get(l.lenderId)!;
      const product = productOf.get(receipt.productCode ?? '');
      const plain = seesDetails(lender) ? plainOf.get(l.borrowerId) : undefined;
      const approved =
        l.amount !== null && l.decidedAt !== null && l.dueOn !== null;
      const interest = approved
        ? simpleInterest(
            l.amount!,
            l.rateBps!,
            daysBetween(bdDate(l.decidedAt!), l.dueOn!),
          )
        : null;
      const active = l.status === LoanStatus.ACTIVE;
      return {
        id: l.id,
        status: l.status,
        receipt: {
          id: receipt.id,
          product: {
            code: product?.code ?? receipt.produceCode,
            name: product?.name ?? receipt.produceCode,
            nameBn: product?.nameBn,
          },
          kg: receipt.quantity,
          unitKg: receipt.unitKg,
          site: siteOf.get(receipt.siteId)?.name ?? '',
        },
        lender: {
          id: lender.id,
          kind: lender.kind,
          name: lender.name,
          nameBn: lender.nameBn,
        },
        borrower: person(l.borrowerId)!,
        borrowerDetails: plain
          ? {
              phone: plain.phone,
              district: plain.district,
              nid: plain.nid,
              dateOfBirth: plain.dateOfBirth,
              address: plain.address,
            }
          : null,
        amountAsked: poishaToTaka(l.amountAsked),
        termMonths: l.termMonths,
        note: l.note,
        appliedAt: l.createdAt,
        decidedBy: l.decidedAt ? person(l.decidedById) : null,
        decidedAt: l.decidedAt,
        declineReason:
          l.status === LoanStatus.DECLINED ? l.declineReason : null,
        amount: approved ? poishaToTaka(l.amount!) : null,
        ratePercent: approved ? poishaToTaka(BigInt(l.rateBps!)) : null,
        dueOn: approved ? l.dueOn : null,
        interest: interest === null ? null : poishaToTaka(interest),
        amountDue:
          interest === null ? null : poishaToTaka(l.amount! + interest),
        paymentReference:
          approved &&
          l.paymentRefEnc &&
          (seesDetails(lender) || l.borrowerId === actor.id)
            ? this.crypto.decrypt(l.paymentRefEnc, refContext(l.id))
            : null,
        closedBy: l.closedAt ? person(l.closedById) : null,
        closedAt: l.closedAt,
        defaultClaimable: active && now.getTime() / 1000 >= bdDayEnd(l.dueOn!),
        lenderSide: sideOf(lender),
      };
    });
  }
}

/** What the ledger keeps of an application: who asks whom for what, against which receipt. */
export function applicationFingerprint(
  l: Pick<
    Loan,
    | 'id'
    | 'receiptId'
    | 'borrowerId'
    | 'lenderId'
    | 'amountAsked'
    | 'termMonths'
    | 'note'
  >,
): string {
  return fingerprint('lending.application', {
    v: 1,
    loanId: l.id,
    receiptId: l.receiptId,
    borrowerId: l.borrowerId,
    lenderId: l.lenderId,
    amountAsked: l.amountAsked.toString(),
    termMonths: l.termMonths,
    note: l.note,
  });
}

/** What the ledger keeps of a loan's terms, the payment reference as its keyed hash. */
export function loanTermsFingerprint(
  l: Pick<Loan, 'id' | 'amount' | 'rateBps' | 'dueOn'>,
  paymentRefHash: string,
): string {
  return fingerprint('lending.terms', {
    v: 1,
    loanId: l.id,
    amount: String(l.amount),
    rateBps: l.rateBps,
    dueOn: l.dueOn,
    paymentRefHash,
  });
}

export const refContext = (loanId: string) => `loans.payment_ref:${loanId}`;

function inStatus(loan: Loan, status: LoanStatus): void {
  if (loan.status !== status) {
    throw new ConflictException({
      message: `This loan is ${loan.status}`,
      code: ErrorCode.LOAN_WRONG_STATUS,
      details: { status: loan.status },
    });
  }
}
