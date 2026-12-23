import { Lender } from '../lenders/entities/lender.entity';
import {
  actsForLender,
  lenderActedFor,
  lenderSeenBy,
} from '../lenders/lender-side';
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { ContractTransaction } from 'ethers';
import {
  Brackets,
  In,
  type ObjectLiteral,
  QueryFailedError,
  Repository,
} from 'typeorm';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import type { WarehouseReceipt as WarehouseReceiptContract } from '../../blockchain/generated';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { fingerprint } from '../../blockchain/utils/fingerprint';
import { uuidToBytes32 } from '../../blockchain/utils/ids';
import { IdentityCryptoService } from '../../common/crypto/identity-crypto.service';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import { searchWords } from '../../common/search/words';
import type { AuthUser } from '../auth/auth-user';
import { SmsSender } from '../auth/sms/sms-sender';
import { normalisePhone } from '../participants/id-check/id-check';
import { Product } from '../products/entities/product.entity';
import { PersonalDetails } from '../users/entities/personal-details.entity';
import { User } from '../users/entities/user.entity';
import { Language } from '../users/language';
import { PeopleNames } from '../users/people-names';
import { PersonalDetailsCodec } from '../users/personal-details.codec';
import { PersonSearch } from '../users/person-search';
import { holdsRole, Role } from '../users/roles';
import { requireForSale } from '../warehouse/receipt-purpose';
import { WarehouseOperator } from '../warehouse/entities/warehouse-operator.entity';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import { receiptNumberRange } from '../warehouse/warehouse.service';
import { ReceiptStatus } from '../warehouse/warehouse.enums';
import type {
  HandOverDto,
  ListReleasesQueryDto,
  ReleaseDto,
  RequestReleaseDto,
  ResolveReleaseDto,
} from './dto/releases.dto';
import { Release } from './entities/release.entity';
import { OPEN_RELEASE, ReleaseStatus } from './releases.enums';

/** Wrong codes before the code stops working: the holder sends a new one. */
export const CODE_TRIES = 5;
/** Before the holder may send a new code. */
export const RESEND_SECONDS = 60;

/** Who sees every release. */
const OFFICE: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.AUDITOR,
]);

/** Still open, or about to be: one per receipt. */
const UNSETTLED = [ReleaseStatus.SUBMITTED, ...OPEN_RELEASE];

const bengaliDigits = (s: string) =>
  s.replace(/\d/g, (d) => String.fromCharCode(0x09e6 + Number(d)));

/** Encryption context: binds a value to its release and column. */
const ctx = (id: string, column: string) => `releases.${column}:${id}`;

/** Fingerprint of who collects, on the ledger: the holder (nobody named) or the person named. */
export function collectorFingerprint(
  releaseId: string,
  collector: { name: string; phone: string } | null,
): string {
  return fingerprint('warehouse.release-collector', {
    releaseId,
    name: collector?.name ?? null,
    phone: collector?.phone ?? null,
  });
}

/** Fingerprint of the operator's hand-over record (the ledger keeps the kilograms itself). */
export function handoverFingerprint(releaseId: string, notes: string): string {
  return fingerprint('warehouse.release-handover', { releaseId, notes });
}

/** Fingerprint of a dispute's reason, or of the admin's reason settling it. */
export function releaseReasonFingerprint(
  releaseId: string,
  kind: 'dispute' | 'resolution',
  reason: string,
): string {
  return fingerprint('warehouse.release-reason', { releaseId, kind, reason });
}

/**
 * Collecting crop (WarehouseReceipt's releases). The holder asks for some
 * or all of a receipt's kilograms not held for sell orders, optionally
 * naming someone to collect them; the ledger sets them aside at once, and a
 * 6-digit gate code goes by SMS to whoever collects (the holder sees it in
 * the app too). At the gate an operator of the site records what was handed
 * over and enters the code: the hand-over goes to the ledger with the
 * operator's key and the confirmation with the holder's, so the kilograms
 * leave the receipt there and then. The holder may take a request back
 * until then; the holder or the operator may dispute it, and an admin
 * settles it.
 */
@Injectable()
export class ReleasesService {
  private readonly logger = new Logger(ReleasesService.name);

  constructor(
    @InjectRepository(Release) private readonly releases: Repository<Release>,
    @InjectRepository(WarehouseReceipt)
    private readonly receipts: Repository<WarehouseReceipt>,
    @InjectRepository(WarehouseOperator)
    private readonly operators: Repository<WarehouseOperator>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(PersonalDetails)
    private readonly details: Repository<PersonalDetails>,
    private readonly codec: PersonalDetailsCodec,
    private readonly crypto: IdentityCryptoService,
    private readonly sms: SmsSender,
    private readonly people: PeopleNames,
    private readonly search: PersonSearch,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
  ) {}

  // --- The holder ---

  async request(actor: AuthUser, dto: RequestReleaseDto): Promise<ReleaseDto> {
    const receiptId = dto.receiptId.toLowerCase();
    const receipt = await this.receipts.findOneBy({ id: receiptId });
    const forLender =
      !!receipt &&
      receipt.ownerId !== actor.id &&
      (await actsForLender(this.releases.manager, actor, receipt.ownerId));
    if (!receipt || (receipt.ownerId !== actor.id && !forLender)) {
      throw new NotFoundException({
        message: 'Receipt not found',
        code: ErrorCode.RECEIPT_NOT_FOUND,
      });
    }
    if (forLender && !dto.collector) {
      throw new UnprocessableEntityException({
        message: 'Name who will collect the lender’s crop',
        code: ErrorCode.COLLECTOR_REQUIRED,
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
    if (await this.releases.existsBy({ receiptId, status: In(UNSETTLED) })) {
      throw releaseOpen();
    }
    const free =
      receipt.quantity - (await heldForOrders(this.releases, receiptId));
    if (dto.quantity % receipt.unitKg !== 0 || dto.quantity > free) {
      throw quantityInvalid(free, receipt.unitKg);
    }
    let collector: { name: string; phone: string } | null = null;
    if (dto.collector) {
      const phone = normalisePhone(dto.collector.phone);
      if (!phone) {
        throw new UnprocessableEntityException({
          message: 'Enter a Bangladeshi mobile number',
          code: ErrorCode.PHONE_INVALID,
        });
      }
      collector = { name: dto.collector.name, phone };
    }

    const id = randomUUID();
    const code = newCode();
    const collectorHash = collectorFingerprint(id, collector);
    try {
      await this.releases.insert({
        id,
        receiptId,
        siteId: receipt.siteId,
        holderId: receipt.ownerId,
        requestedById: actor.id,
        quantity: dto.quantity,
        collectorNameEnc: collector
          ? this.crypto.encrypt(collector.name, ctx(id, 'collectorName'))
          : null,
        collectorPhoneEnc: collector
          ? this.crypto.encrypt(collector.phone, ctx(id, 'collectorPhone'))
          : null,
        collectorHash,
        codeEnc: this.crypto.encrypt(code, ctx(id, 'code')),
        codeSentAt: new Date(),
        status: ReleaseStatus.SUBMITTED,
      });
    } catch (error) {
      // Another request for the receipt got in first.
      if (uniqueClash(error)) throw releaseOpen();
      throw error;
    }
    try {
      await this.send(actor.keyIndex, (c) =>
        c.requestRelease.populateTransaction(
          uuidToBytes32(id),
          receiptId,
          dto.quantity,
          collectorHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException)
        await this.releases.delete({ id });
      throw error;
    }
    await this.textCode(id, code);
    return this.one(actor, id);
  }

  /** The holder takes back a request nothing was handed over for yet. */
  async cancel(actor: AuthUser, id: string): Promise<ReleaseDto> {
    const rel = await this.holders(actor, id);
    requireStatus(rel, ReleaseStatus.REQUESTED);
    await this.send(actor.keyIndex, (c) =>
      c.cancelRelease.populateTransaction(uuidToBytes32(id)),
    );
    return this.one(actor, id);
  }

  /** A new gate code (the old one stops working), sent to whoever collects. */
  async newCode(actor: AuthUser, id: string): Promise<ReleaseDto> {
    const rel = await this.holders(actor, id);
    requireStatus(rel, ReleaseStatus.REQUESTED, ReleaseStatus.HANDED_OVER);
    const wait = Math.ceil(
      RESEND_SECONDS - (Date.now() - rel.codeSentAt.getTime()) / 1000,
    );
    if (wait > 0) {
      throw new HttpException(
        {
          message: `A new code can be sent in ${wait} seconds`,
          code: ErrorCode.RELEASE_CODE_TOO_SOON,
          details: { seconds: wait },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const code = newCode();
    await this.releases.update(
      { id },
      {
        codeEnc: this.crypto.encrypt(code, ctx(id, 'code')),
        codeTries: 0,
        codeSentAt: new Date(),
      },
    );
    await this.textCode(id, code);
    return this.one(actor, id);
  }

  // --- The operator at the gate ---

  /**
   * The operator records what was handed over and enters the collector's
   * code: the hand-over goes to the ledger, then the holder's confirmation,
   * and the kilograms leave the receipt. If the confirmation did not go
   * through, entering the code again sends just that.
   */
  async handOver(
    actor: AuthUser,
    id: string,
    dto: HandOverDto,
  ): Promise<ReleaseDto> {
    const rel = await this.sites(actor, id);
    requireStatus(rel, ReleaseStatus.REQUESTED, ReleaseStatus.HANDED_OVER);
    const unitKg = await this.unitOf(rel);
    if (dto.quantity % unitKg !== 0 || dto.quantity > rel.quantity) {
      throw quantityInvalid(rel.quantity, unitKg);
    }
    await this.checkCode(rel, dto.code);
    if (rel.status === ReleaseStatus.REQUESTED) {
      const handoverHash = handoverFingerprint(id, dto.notes);
      await this.releases.update(
        { id },
        { handoverNotes: dto.notes, handoverHash },
      );
      try {
        await this.send(actor.keyIndex, (c) =>
          c.recordHandover.populateTransaction(
            uuidToBytes32(id),
            dto.quantity,
            handoverHash,
          ),
        );
      } catch (error) {
        if (error instanceof ContractRevertException)
          await this.releases.update(
            { id },
            { handoverNotes: null, handoverHash: null },
          );
        throw error;
      }
    }
    // The holder, or who asked for the lender holding it.
    const holder = await this.users.findOneByOrFail({
      id: rel.requestedById ?? rel.holderId,
    });
    await this.send(holder.keyIndex, (c) =>
      c.confirmRelease.populateTransaction(uuidToBytes32(id)),
    );
    return this.one(actor, id);
  }

  // --- Disputes ---

  /** The holder, or an operator of the site, disputes an open request. */
  async dispute(
    actor: AuthUser,
    id: string,
    reason: string,
  ): Promise<ReleaseDto> {
    const rel = await this.find(id);
    if (
      rel.holderId !== actor.id &&
      !(await actsForLender(this.releases.manager, actor, rel.holderId))
    ) {
      await this.sites(actor, id);
    }
    requireStatus(rel, ReleaseStatus.REQUESTED, ReleaseStatus.HANDED_OVER);
    await this.withReason(
      id,
      { disputeReason: reason, disputedById: actor.id },
      { disputeReason: null, disputedById: null },
      () =>
        this.send(actor.keyIndex, (c) =>
          c.disputeRelease.populateTransaction(
            uuidToBytes32(id),
            releaseReasonFingerprint(id, 'dispute', reason),
          ),
        ),
    );
    return this.one(actor, id);
  }

  /** An admin settles a dispute: what left the warehouse, or 0 for nothing. */
  async resolve(
    actor: AuthUser,
    id: string,
    dto: ResolveReleaseDto,
  ): Promise<ReleaseDto> {
    const rel = await this.find(id);
    requireStatus(rel, ReleaseStatus.DISPUTED);
    const unitKg = await this.unitOf(rel);
    if (dto.quantity % unitKg !== 0 || dto.quantity > rel.quantity) {
      throw quantityInvalid(rel.quantity, unitKg);
    }
    await this.withReason(
      id,
      { resolutionReason: dto.reason, resolvedById: actor.id },
      { resolutionReason: null, resolvedById: null },
      () =>
        this.send(actor.keyIndex, (c) =>
          c.resolveRelease.populateTransaction(
            uuidToBytes32(id),
            dto.quantity,
            releaseReasonFingerprint(id, 'resolution', dto.reason),
          ),
        ),
    );
    return this.one(actor, id);
  }

  // --- Reading ---

  async list(
    actor: AuthUser,
    q: ListReleasesQueryDto,
  ): Promise<Paginated<ReleaseDto>> {
    const qb = this.releases
      .createQueryBuilder('r')
      .where(`r.status <> 'submitted'`);
    const office = OFFICE.has(actor.role);
    const site = office ? null : await this.siteOf(actor);
    if (site) qb.andWhere('r.site_id = :site', { site });
    else if (!office) {
      // Theirs, and a bank's staff also their bank's.
      const lender = await lenderSeenBy(this.releases.manager, actor);
      qb.andWhere('r.holder_id IN (:...holders)', {
        holders: lender ? [actor.id, lender] : [actor.id],
      });
    }

    const open = q.status === 'open';
    if (open) qb.andWhere('r.status IN (:...open)', { open: OPEN_RELEASE });
    else if (q.status) qb.andWhere('r.status = :st', { st: q.status });

    const text = (q.q ?? '').trim();
    if (text) {
      const number = receiptNumberRange(text);
      const words = searchWords(text);
      const person =
        office || site
          ? this.search.condition('r.holder_id', text, 'Holder')
          : null;
      qb.andWhere(
        new Brackets((b) => {
          b.where(
            `r.receipt_id IN (SELECT wr.id FROM warehouse_receipts wr
               WHERE wr.product_code IN (SELECT p.code FROM products p WHERE p.code = :code${
                 words.length
                   ? ` OR (${words
                       .map(
                         (_, i) => `(p.name ~* :w${i} OR p.name_bn ~* :w${i})`,
                       )
                       .join(' AND ')})`
                   : ''
               }))`,
            {
              code: text.toUpperCase(),
              ...Object.fromEntries(
                words.map((w, i) => [`w${i}`, `\\m${w}\\M`]),
              ),
            },
          );
          if (number) {
            b.orWhere(
              'r.receipt_id >= :idFrom AND r.receipt_id < :idTo',
              number,
            );
          }
          if (person) b.orWhere(person.sql, person.params);
        }),
      );
    }
    const unsettled =
      open ||
      (q.status !== undefined &&
        (OPEN_RELEASE as readonly string[]).includes(q.status));
    const [rows, total] = await qb
      .orderBy('r.created_at', unsettled ? 'ASC' : 'DESC')
      .addOrderBy('r.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(actor, rows), total, q);
  }

  async one(actor: AuthUser, id: string): Promise<ReleaseDto> {
    const row = await this.find(id);
    if (
      !OFFICE.has(actor.role) &&
      row.holderId !== actor.id &&
      row.holderId !== (await lenderSeenBy(this.releases.manager, actor))
    ) {
      if ((await this.siteOf(actor)) !== row.siteId) throw notFound();
    }
    return (await this.dtos(actor, [row]))[0]!;
  }

  // --- Helpers ---

  private async find(id: string): Promise<Release> {
    const row = await this.releases.findOneBy({ id });
    if (!row || row.status === ReleaseStatus.SUBMITTED) throw notFound();
    return row;
  }

  /** Kg in one unit of the release's receipt: it moves in whole units. */
  private async unitOf(rel: Release): Promise<number> {
    const r = await this.receipts.findOne({
      where: { id: rel.receiptId },
      select: { id: true, unitKg: true },
    });
    return r!.unitKg;
  }

  /** The actor's own request. */
  private async holders(actor: AuthUser, id: string): Promise<Release> {
    const row = await this.find(id);
    if (
      row.holderId !== actor.id &&
      !(await actsForLender(this.releases.manager, actor, row.holderId))
    ) {
      throw notFound();
    }
    return row;
  }

  /** A request at the site the actor runs. */
  private async sites(actor: AuthUser, id: string): Promise<Release> {
    const row = await this.find(id);
    if ((await this.siteOf(actor)) !== row.siteId) throw notFound();
    return row;
  }

  /** The site an operator runs; null for anyone else. */
  private async siteOf(actor: AuthUser): Promise<string | null> {
    if (!holdsRole(actor, Role.WAREHOUSE)) return null;
    const row = await this.operators.findOneBy({ operatorId: actor.id });
    return row?.siteId ?? null;
  }

  /**
   * Checks the gate code. A wrong one counts against it (atomically, so
   * tries at once all count), and at the limit it stops working.
   */
  private async checkCode(rel: Release, code: string): Promise<void> {
    if (rel.codeTries >= CODE_TRIES) throw codeLocked();
    const real = Buffer.from(
      this.crypto.decrypt(rel.codeEnc, ctx(rel.id, 'code')),
    );
    const given = Buffer.from(code);
    if (real.length === given.length && timingSafeEqual(real, given)) return;
    const [[row]] = await this.releases.query<[[{ tries: number }], number]>(
      `UPDATE "releases" SET "code_tries" = "code_tries" + 1 WHERE "id" = $1 RETURNING "code_tries" AS "tries"`,
      [rel.id],
    );
    const left = CODE_TRIES - row!.tries;
    if (left <= 0) throw codeLocked();
    throw new UnprocessableEntityException({
      message: `That code is wrong: ${left} tries left`,
      code: ErrorCode.RELEASE_CODE_WRONG,
      details: { triesLeft: left },
    });
  }

  /** Saves a reason, sends its fingerprint, and takes the reason back if the ledger refuses. */
  private async withReason(
    id: string,
    saved: Partial<Release>,
    undo: Partial<Release>,
    send: () => Promise<unknown>,
  ): Promise<void> {
    await this.releases.update({ id }, saved);
    try {
      await send();
    } catch (error) {
      if (error instanceof ContractRevertException)
        await this.releases.update({ id }, undo);
      throw error;
    }
  }

  /** Texts the gate code to whoever collects, in the holder's language. */
  private async textCode(id: string, code: string): Promise<void> {
    const rel = await this.releases.findOneByOrFail({ id });
    const [holder, receipt, site] = await Promise.all([
      this.users.findOneByOrFail({ id: rel.requestedById ?? rel.holderId }),
      this.receipts.findOneByOrFail({ id: rel.receiptId }),
      this.releases.manager.findOneByOrFail(WarehouseSite, { id: rel.siteId }),
    ]);
    const product = receipt.productCode
      ? await this.releases.manager.findOneBy(Product, {
          code: receipt.productCode,
        })
      : null;
    const phone = rel.collectorPhoneEnc
      ? this.crypto.decrypt(rel.collectorPhoneEnc, ctx(id, 'collectorPhone'))
      : this.codec.openPhone(
          await this.details.findOneByOrFail({ userId: rel.holderId }),
        );
    const kg = rel.quantity.toLocaleString('en-IN');
    const text =
      holder.language === Language.BENGALI
        ? `WeGro: ${site.name}-এ ${product?.nameBn ?? receipt.produceCode} ${bengaliDigits(kg)} কেজি তোলার কোড ${code}। মাল বুঝে পাওয়ার পরই গুদামকে কোডটি দিন।`
        : `WeGro: code to collect ${kg} kg of ${product?.name ?? receipt.produceCode} at ${site.name}: ${code}. Give it to the warehouse only once you have the goods.`;
    try {
      await this.sms.send(phone, text);
    } catch (error) {
      // The holder still sees the code in the app, and can send a new one.
      this.logger.warn(
        `Gate code for release ${id} not sent: ${String(error)}`,
      );
    }
  }

  private async send(
    keyIndex: number,
    build: (c: WarehouseReceiptContract) => Promise<ContractTransaction>,
  ) {
    const result = await this.tx.send(keyIndex, 'WarehouseReceipt', build);
    await this.applier.apply(result);
    return result;
  }

  private async dtos(actor: AuthUser, rows: Release[]): Promise<ReleaseDto[]> {
    if (rows.length === 0) return [];
    const receiptIds = [...new Set(rows.map((r) => r.receiptId))];
    const siteIds = [...new Set(rows.map((r) => r.siteId))];
    const [receipts, sites] = await Promise.all([
      this.receipts.findBy({ id: In(receiptIds) }),
      this.releases.manager.findBy(WarehouseSite, { id: In(siteIds) }),
    ]);
    const receiptOf = new Map(receipts.map((r) => [r.id, r]));
    const siteOf = new Map(sites.map((s) => [s.id, s]));
    const codes = [
      ...new Set(receipts.map((r) => r.productCode).filter((c) => c !== null)),
    ];
    const products = codes.length
      ? await this.releases.manager.findBy(Product, { code: In(codes) })
      : [];
    const productOf = new Map(products.map((p) => [p.code, p]));
    const office = OFFICE.has(actor.role);
    const staff = office || holdsRole(actor, Role.WAREHOUSE);
    const names = await this.people.names([
      ...new Set(
        rows.flatMap((r) => [
          r.holderId,
          ...(staff && r.operatorId ? [r.operatorId] : []),
        ]),
      ),
    ]);
    // A lender collecting its own crop: named as the lender.
    const lenders = await this.releases.manager.find(Lender, {
      where: { id: In([...new Set(rows.map((r) => r.holderId))]) },
      select: { id: true, name: true },
    });
    for (const l of lenders) names.set(l.id, l.name);
    const actingFor = await lenderActedFor(this.releases.manager, actor);
    return rows.map((r) => {
      const receipt = receiptOf.get(r.receiptId)!;
      const product = receipt.productCode
        ? productOf.get(receipt.productCode)
        : undefined;
      const mine = r.holderId === actor.id || r.holderId === actingFor;
      const open = (OPEN_RELEASE as readonly ReleaseStatus[]).includes(
        r.status,
      );
      return {
        id: r.id,
        receipt: {
          id: receipt.id,
          quantity: receipt.quantity,
          unitKg: receipt.unitKg,
          expiresOn: receipt.expiresOn,
        },
        product: product
          ? { code: product.code, name: product.name, nameBn: product.nameBn }
          : null,
        site: { id: r.siteId, name: siteOf.get(r.siteId)!.name },
        holder: { id: r.holderId, fullName: names.get(r.holderId) ?? '' },
        collector:
          r.collectorNameEnc && r.collectorPhoneEnc
            ? {
                name: this.crypto.decrypt(
                  r.collectorNameEnc,
                  ctx(r.id, 'collectorName'),
                ),
                phone: this.crypto.decrypt(
                  r.collectorPhoneEnc,
                  ctx(r.id, 'collectorPhone'),
                ),
              }
            : null,
        quantity: r.quantity,
        handedOver: r.handedOver,
        status: r.status,
        code:
          mine && open && r.status !== ReleaseStatus.DISPUTED
            ? this.crypto.decrypt(r.codeEnc, ctx(r.id, 'code'))
            : null,
        codeLocked: r.codeTries >= CODE_TRIES,
        codeSentAt: r.codeSentAt,
        handoverNotes: r.handoverNotes,
        handedOverAt: r.handedOverAt,
        operator:
          staff && r.operatorId
            ? { id: r.operatorId, fullName: names.get(r.operatorId) ?? '' }
            : null,
        disputeReason: r.disputeReason,
        disputedBy: r.disputedById
          ? r.disputedById === r.holderId
            ? 'holder'
            : 'operator'
          : null,
        disputedAt: r.disputedAt,
        resolutionReason: r.resolutionReason,
        requestedAt: r.requestedAt,
        closedAt: r.closedAt,
        txHash: r.txHash,
        createdAt: r.createdAt,
      };
    });
  }
}

/**
 * Kilograms of a receipt held for open sell orders, and for its trades
 * waiting for payment.
 */
export async function heldForOrders(
  repo: Repository<ObjectLiteral>,
  receiptId: string,
): Promise<number> {
  const rows = await repo.query<Array<{ held: string | null }>>(
    `SELECT COALESCE((SELECT SUM("remaining") FROM "orders"
              WHERE "receipt_id" = $1 AND "status" IN ('submitted', 'open')), 0)
          + COALESCE((SELECT SUM("quantity") FROM "trades"
              WHERE "receipt_id" = $1 AND "status" = 'awaiting_payment'), 0) AS "held"`,
    [receiptId],
  );
  return Number(rows[0]?.held ?? 0);
}

/** A 6-digit code, any of the million equally likely. */
function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

function requireStatus(rel: Release, ...allowed: ReleaseStatus[]): void {
  if (!allowed.includes(rel.status)) {
    throw new ConflictException({
      message: `This collection request is ${rel.status.replace('_', ' ')}`,
      code: ErrorCode.RELEASE_WRONG_STATUS,
      details: { status: rel.status },
    });
  }
}

function notFound(): NotFoundException {
  return new NotFoundException({
    message: 'Collection request not found',
    code: ErrorCode.RELEASE_NOT_FOUND,
  });
}

function releaseOpen(): ConflictException {
  return new ConflictException({
    message: 'This receipt already has an open collection request',
    code: ErrorCode.RELEASE_OPEN,
  });
}

function quantityInvalid(
  available: number,
  unit: number,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    message: `Give whole units of ${unit} kg, at most ${available} kg`,
    code: ErrorCode.RELEASE_QUANTITY_INVALID,
    details: { available, unit },
  });
}

function codeLocked(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    message: 'Too many wrong codes: the holder must send a new one',
    code: ErrorCode.RELEASE_CODE_LOCKED,
  });
}

function uniqueClash(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error as { driverError?: { code?: string } }).driverError?.code === '23505'
  );
}
