import { randomBytes, randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { ContractTransaction } from 'ethers';
import {
  Brackets,
  In,
  IsNull,
  Not,
  Repository,
  type SelectQueryBuilder,
} from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ContractsRegistry } from '../../blockchain/contracts.registry';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import type { WarehouseReceipt as ReceiptContract } from '../../blockchain/generated';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { fingerprint } from '../../blockchain/utils/fingerprint';
import {
  codeToBytes32,
  uuidToBytes32,
  ZERO_BYTES32,
} from '../../blockchain/utils/ids';
import { Paginated } from '../../common/dto/pagination.dto';
import {
  matchesWord,
  searchWords,
  wordPattern,
} from '../../common/search/words';
import {
  BD_DISTRICTS,
  isDistrictCode,
} from '../../common/reference/bd-districts';
import { bdDate, bdDayEnd, isPastDay } from '../../common/time/bd-dates';
import type { EnvironmentVariables } from '../../config/env.validation';
import type { AuthUser } from '../auth/auth-user';
import { CatalogService } from '../catalog/catalog.service';
import { ProduceCategory } from '../catalog/catalog.enums';
import { normaliseDecimal } from '../../common/text/measurements';
import { PersonRefDto } from '../../common/dto/refs.dto';
import { normalisePhone } from '../participants/id-check/id-check';
import { PeopleNames } from '../users/people-names';
import { PersonalDetailsCodec } from '../users/personal-details.codec';
import { ChainState, User } from '../users/entities/user.entity';
import { PersonSearch } from '../users/person-search';
import { holdsRole, ParticipantStatus, Role } from '../users/roles';
import type {
  CreateSiteDto,
  IssueReceiptDto,
  ListReceiptsQueryDto,
  ListSitesQueryDto,
  RecheckDto,
  ReceiptDetailDto,
  ReceiptDto,
  ReceiptVerificationDto,
  SiteDto,
  UpdateSiteDto,
} from './dto/warehouse.dto';
import { ReceiptRecheck } from './entities/receipt-recheck.entity';
import { WarehouseInspector } from './entities/warehouse-inspector.entity';
import { WarehouseOperator } from './entities/warehouse-operator.entity';
import { WarehouseReceipt } from './entities/warehouse-receipt.entity';
import { WarehouseSite } from './entities/warehouse-site.entity';
import { RECEIPT_ID, ReceiptStatus } from './warehouse.enums';
import { ErrorCode } from '../../common/errors/error-code';
import { type Problem, problem } from '../../common/errors/problem';

const STAFF: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);

/** Intake or re-check values as stored and fingerprinted. */
interface IntakeValues {
  bagCount: number | null;
  moisturePercent: string | null;
  storageBay: string | null;
  notes: string | null;
}

/**
 * Warehouse sites, their operators, and receipts (WarehouseReceipt). The
 * ledger's rules are checked here first for precise errors, then again by the
 * contract, which is the final word.
 */
@Injectable()
export class WarehouseService {
  private readonly appUrl: string;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    @InjectRepository(WarehouseSite)
    private readonly sites: Repository<WarehouseSite>,
    @InjectRepository(WarehouseOperator)
    private readonly operators: Repository<WarehouseOperator>,
    @InjectRepository(WarehouseInspector)
    private readonly inspectors: Repository<WarehouseInspector>,
    @InjectRepository(WarehouseReceipt)
    private readonly receipts: Repository<WarehouseReceipt>,
    @InjectRepository(ReceiptRecheck)
    private readonly rechecks: Repository<ReceiptRecheck>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly catalog: CatalogService,
    private readonly people: PeopleNames,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
    private readonly contracts: ContractsRegistry,
    private readonly clock: ChainClock,
    private readonly search: PersonSearch,
    private readonly codec: PersonalDetailsCodec,
  ) {
    this.appUrl = config
      .get('PUBLIC_APP_URL', { infer: true })
      .replace(/\/+$/, '');
  }

  verifyUrl(receiptId: string): string {
    return `${this.appUrl}/verify/receipt/${receiptId}`;
  }

  // --- Sites ---

  async createSite(actor: AuthUser, dto: CreateSiteDto): Promise<SiteDto> {
    const site = this.sites.create({
      id: randomUUID(),
      name: dto.name,
      districtCode: dto.districtCode,
      address: dto.address,
      storageType: dto.storageType,
      capacityKg: dto.capacityKg ?? null,
      status: 'submitted',
      createdById: actor.id,
    });
    site.detailsHash = siteFingerprint(site);
    try {
      await this.sites.insert(site);
    } catch (error) {
      throw nameTaken(error) ?? error;
    }
    try {
      await this.send(actor, (c) =>
        c.registerSite.populateTransaction(
          uuidToBytes32(site.id),
          site.detailsHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException)
        await this.sites.delete({ id: site.id });
      throw error;
    }
    return this.site(actor, site.id);
  }

  /**
   * Sites by name; an operator or an inspector sees only their own.
   * Searched by words of the name, the address or the district (every word
   * must match one).
   */
  async listSites(
    actor: AuthUser,
    q: ListSitesQueryDto = {},
  ): Promise<SiteDto[]> {
    const qb = this.sites.createQueryBuilder('s');
    const mine = await this.ownSites(actor);
    if (mine) qb.where('s.id IN (:...mine)', { mine: orNone(mine) });
    if (q.state)
      qb.andWhere('s.closed = :closed', { closed: q.state === 'closed' });
    searchWords(q.q).forEach((w, i) => {
      const districts = Object.entries(BD_DISTRICTS)
        .filter(([, d]) => matchesWord(d.name, w))
        .map(([code]) => code);
      qb.andWhere(
        new Brackets((b) => {
          b.where(`s.name ~* :sw${i}`, { [`sw${i}`]: wordPattern(w) }).orWhere(
            `s.address ~* :sw${i}`,
          );
          if (districts.length > 0) {
            b.orWhere(`s.district_code IN (:...sd${i})`, {
              [`sd${i}`]: districts,
            });
          }
        }),
      );
    });
    const rows = await qb.orderBy('s.name', 'ASC').getMany();
    return this.siteDtos(rows);
  }

  /**
   * New details for a site: kept here and their fingerprint sent to the
   * ledger; if the ledger refuses, the old details are put back.
   */
  async updateSite(
    actor: AuthUser,
    id: string,
    dto: UpdateSiteDto,
  ): Promise<SiteDto> {
    const site = await this.registeredSite(id);
    const next: WarehouseSite = Object.assign(this.sites.create(), site, {
      name: dto.name ?? site.name,
      districtCode: dto.districtCode ?? site.districtCode,
      address: dto.address ?? site.address,
      storageType: dto.storageType ?? site.storageType,
      capacityKg:
        dto.capacityKg === undefined ? site.capacityKg : dto.capacityKg,
    });
    next.detailsHash = siteFingerprint(next);
    if (next.detailsHash === site.detailsHash) return this.site(actor, id);
    const fields = (s: WarehouseSite) => ({
      name: s.name,
      districtCode: s.districtCode,
      address: s.address,
      storageType: s.storageType,
      capacityKg: s.capacityKg,
      detailsHash: s.detailsHash,
    });
    try {
      await this.sites.update({ id }, fields(next));
    } catch (error) {
      throw nameTaken(error) ?? error;
    }
    try {
      await this.send(actor, (c) =>
        c.updateSite.populateTransaction(uuidToBytes32(id), next.detailsHash),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.sites.update({ id }, fields(site));
      }
      throw error;
    }
    return this.site(actor, id);
  }

  /**
   * Closes a site to new goods and operators, or opens it again. What it
   * holds stays valid and is still re-checked and released there.
   */
  async setClosed(
    actor: AuthUser,
    id: string,
    closed: boolean,
  ): Promise<SiteDto> {
    const site = await this.registeredSite(id);
    if (site.closed !== closed) {
      await this.send(actor, (c) =>
        c.setSiteClosed.populateTransaction(uuidToBytes32(id), closed),
      );
    }
    return this.site(actor, id);
  }

  async site(actor: AuthUser, id: string): Promise<SiteDto> {
    const site = await this.sites.findOneBy({ id });
    const mine = await this.ownSites(actor);
    if (!site || (mine && !mine.includes(id))) {
      throw new NotFoundException({
        message: 'Site not found',
        code: ErrorCode.SITE_NOT_FOUND,
      });
    }
    return (await this.siteDtos([site]))[0];
  }

  /** Assigns a verified warehouse operator to a site (null removes them from any site). */
  async assignOperator(
    actor: AuthUser,
    operatorId: string,
    siteId: string | null,
  ): Promise<SiteDto | null> {
    const operator = await this.users.findOneBy({ id: operatorId });
    if (
      !operator ||
      operator.role !== Role.WAREHOUSE ||
      operator.status !== ParticipantStatus.VERIFIED ||
      operator.chainState !== ChainState.CONFIRMED
    ) {
      throw new UnprocessableEntityException({
        message: 'Only a verified warehouse operator can be assigned',
        code: ErrorCode.WAREHOUSE_OPERATOR_INVALID,
      });
    }
    if (siteId) {
      const site = await this.sites.findOneBy({ id: siteId });
      if (!site || site.status !== 'registered')
        throw new NotFoundException({
          message: 'Site not found',
          code: ErrorCode.SITE_NOT_FOUND,
        });
      if (site.closed) throw siteClosed();
    }
    await this.send(actor, (c) =>
      c.assignOperator.populateTransaction(
        uuidToBytes32(operatorId),
        siteId ? uuidToBytes32(siteId) : ZERO_BYTES32,
      ),
    );
    return siteId ? this.site(actor, siteId) : null;
  }

  /**
   * Puts a verified quality inspector on an open site, or takes them off it
   * (open or closed). Asking for what already holds changes nothing.
   */
  async setInspector(
    actor: AuthUser,
    siteId: string,
    inspectorId: string,
    assigned: boolean,
  ): Promise<SiteDto> {
    const site = await this.registeredSite(siteId);
    const now = await this.inspectors.existsBy({
      inspectorId,
      siteId,
      assigned: true,
    });
    if (now === assigned) return this.site(actor, siteId);
    if (assigned) {
      const inspector = await this.users.findOneBy({ id: inspectorId });
      if (
        !inspector ||
        inspector.role !== Role.INSPECTOR ||
        inspector.status !== ParticipantStatus.VERIFIED ||
        inspector.chainState !== ChainState.CONFIRMED
      ) {
        throw new UnprocessableEntityException({
          message: 'Only a verified quality inspector can be assigned',
          code: ErrorCode.INSPECTOR_INVALID,
        });
      }
      if (site.closed) throw siteClosed();
    }
    await this.send(actor, (c) =>
      c.setInspector.populateTransaction(
        uuidToBytes32(inspectorId),
        uuidToBytes32(siteId),
        assigned,
      ),
    );
    return this.site(actor, siteId);
  }

  // --- Receipts ---

  /**
   * The verified seller with this phone number, for an operator taking in
   * their crop: the seller is at the counter and gives it. Only an exact
   * number matches, and only the name comes back.
   */
  async depositor(actor: AuthUser, phone: string): Promise<PersonRefDto> {
    if (!(await this.siteOf(actor.id))) {
      throw new UnprocessableEntityException({
        message: 'You are not assigned to a warehouse site',
        code: ErrorCode.NOT_SITE_OPERATOR,
      });
    }
    const normal = normalisePhone(phone);
    const seller = normal
      ? await this.users.findOneBy({
          phoneIndex: this.codec.phoneIndex(normal),
        })
      : null;
    if (!isDepositor(seller)) {
      throw new NotFoundException({
        message: 'No verified seller has this phone number',
        code: ErrorCode.SELLER_NOT_FOUND,
      });
    }
    const names = await this.people.names([seller.id]);
    return { id: seller.id, fullName: names.get(seller.id) ?? '' };
  }

  /** An operator records intake at their own site and issues the receipt to the depositing seller. */
  async issue(
    actor: AuthUser,
    dto: IssueReceiptDto,
  ): Promise<ReceiptDetailDto> {
    const siteId = await this.siteOf(actor.id);
    if (!siteId) {
      throw new UnprocessableEntityException({
        message: 'You are not assigned to a warehouse site',
        code: ErrorCode.NOT_SITE_OPERATOR,
      });
    }
    if ((await this.sites.findOneBy({ id: siteId }))?.closed) {
      throw siteClosed();
    }
    const seller = await this.users.findOneBy({ id: dto.sellerId });
    if (!isDepositor(seller)) {
      throw new UnprocessableEntityException({
        message: 'Receipts are issued only to a verified seller',
        code: ErrorCode.SELLER_NOT_FOUND,
      });
    }
    const produce = this.catalog.produceTypes.requireActive(dto.produceCode);
    if (produce.category === ProduceCategory.PERISHABLE) {
      throw new UnprocessableEntityException({
        message: 'Fresh produce is sold directly, not stored',
        code: ErrorCode.NOT_STORABLE,
      });
    }

    const today = bdDate(await this.clock.now());
    const problems: Problem[] = [];
    if (dto.intakeDate > today) {
      problems.push(
        problem(
          ErrorCode.INTAKE_IN_FUTURE,
          'intakeDate cannot be in the future',
        ),
      );
    }
    if (dto.expiresOn < today) {
      problems.push(
        problem(ErrorCode.EXPIRY_IN_PAST, 'expiresOn cannot be in the past'),
      );
    }
    if (dto.expiresOn < dto.intakeDate) {
      problems.push(
        problem(
          ErrorCode.EXPIRES_BEFORE_INTAKE,
          'expiresOn cannot be before intakeDate',
        ),
      );
    }
    const intake = this.intake(dto, problems);
    if (problems.length > 0) throw invalid(problems);

    const receipt = this.receipts.create({
      id: `0x${randomBytes(32).toString('hex')}`,
      siteId,
      ownerId: seller.id,
      produceCode: produce.code,
      quantity: dto.quantity,
      originalQuantity: dto.quantity,
      status: ReceiptStatus.SUBMITTED,
      ...intake,
      intakeDate: dto.intakeDate,
      expiresOn: dto.expiresOn,
      issuedById: actor.id,
    });
    receipt.detailsHash = intakeFingerprint(receipt);
    await this.receipts.insert(receipt);

    try {
      await this.send(actor, (c) =>
        c.issueReceipt.populateTransaction(
          receipt.id,
          uuidToBytes32(seller.id),
          codeToBytes32(produce.code),
          dto.quantity,
          bdDayEnd(dto.expiresOn),
          receipt.detailsHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException)
        await this.receipts.delete({ id: receipt.id });
      throw error;
    }
    return this.findOne(actor, receipt.id);
  }

  /** The issuing site extends the storage term after a quality re-check. */
  async extend(
    actor: AuthUser,
    id: string,
    dto: RecheckDto,
  ): Promise<ReceiptDetailDto> {
    const receipt = await this.siteReceipt(actor, id);
    if (
      [
        ReceiptStatus.SUBMITTED,
        ReceiptStatus.COLLECTED,
        ReceiptStatus.SOLD_OUT,
      ].includes(receipt.status)
    ) {
      throw new ConflictException({
        message: `This receipt is ${receipt.status}`,
        code: ErrorCode.RECEIPT_WRONG_STATUS,
        details: { status: receipt.status },
      });
    }
    const today = bdDate(await this.clock.now());
    const problems: Problem[] = [];
    if (dto.checkedOn > today) {
      problems.push(
        problem(ErrorCode.CHECK_IN_FUTURE, 'checkedOn cannot be in the future'),
      );
    }
    if (dto.newExpiresOn <= receipt.expiresOn) {
      problems.push(
        problem(
          ErrorCode.NEW_EXPIRY_NOT_LATER,
          'newExpiresOn must be later than the current expiry',
          { current: receipt.expiresOn },
        ),
      );
    }
    if (dto.newExpiresOn < today) {
      problems.push(
        problem(ErrorCode.EXPIRY_IN_PAST, 'newExpiresOn cannot be in the past'),
      );
    }
    const values = this.intake(dto, problems);
    if (problems.length > 0) throw invalid(problems);

    const recheck = this.rechecks.create({
      receiptId: id,
      checkedOn: dto.checkedOn,
      newExpiresOn: dto.newExpiresOn,
      ...values,
      status: 'submitted',
      checkedById: actor.id,
    });
    recheck.recheckHash = recheckFingerprint(recheck);
    await this.rechecks.insert(recheck);
    try {
      await this.send(actor, (c) =>
        c.extendExpiry.populateTransaction(
          id,
          bdDayEnd(dto.newExpiresOn),
          recheck.recheckHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException)
        await this.rechecks.delete({ id: recheck.id });
      throw error;
    }
    return this.findOne(actor, id);
  }

  /** Unsold goods left the warehouse. Final. */
  async collect(actor: AuthUser, id: string): Promise<ReceiptDetailDto> {
    const receipt = await this.siteReceipt(actor, id);
    if (receipt.status !== ReceiptStatus.ISSUED) {
      throw new ConflictException({
        message: `Only an issued receipt can be collected; this one is ${receipt.status}`,
        code: ErrorCode.RECEIPT_NOT_ISSUED,
        details: { status: receipt.status },
      });
    }
    await this.send(actor, (c) => c.markCollected.populateTransaction(id));
    return this.findOne(actor, id);
  }

  async list(
    actor: AuthUser,
    q: ListReceiptsQueryDto,
  ): Promise<Paginated<ReceiptDto>> {
    const qb = this.receipts
      .createQueryBuilder('r')
      .where("r.status <> 'submitted'");
    await this.scope(actor, qb);
    if (q.siteId) qb.andWhere('r.site_id = :sid', { sid: q.siteId });
    if (q.status) qb.andWhere('r.status = :st', { st: q.status });
    if (q.expiresBy) {
      qb.andWhere('r.status IN (:...held)', { held: HELD }).andWhere(
        'r.expires_on <= :by',
        { by: q.expiresBy },
      );
    }
    this.searchReceipts(qb, q.q);
    const [rows, total] = await qb
      .orderBy(
        q.expiresBy ? 'r.expires_on' : 'r.created_at',
        q.expiresBy ? 'ASC' : 'DESC',
      )
      .addOrderBy('r.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(rows), total, q);
  }

  async findOne(actor: AuthUser, id: string): Promise<ReceiptDetailDto> {
    const qb = this.receipts
      .createQueryBuilder('r')
      .where('r.id = :id', { id });
    await this.scope(actor, qb);
    const receipt = await qb.getOne();
    if (!receipt)
      throw new NotFoundException({
        message: 'Receipt not found',
        code: ErrorCode.RECEIPT_NOT_FOUND,
      });
    const [[dto], rechecks, children] = await Promise.all([
      this.dtos([receipt]),
      this.rechecks.find({
        where: { receiptId: id },
        order: { createdAt: 'ASC' },
      }),
      this.receipts.find({
        where: { parentId: id },
        select: { id: true },
        order: { createdAt: 'ASC' },
      }),
    ]);
    return Object.assign(dto, {
      rechecks: rechecks.map((c) => ({
        checkedOn: c.checkedOn,
        newExpiresOn: c.newExpiresOn,
        bagCount: c.bagCount,
        moisturePercent: c.moisturePercent,
        storageBay: c.storageBay,
        notes: c.notes,
        status: c.status,
      })),
      children: children.map((c) => c.id),
    });
  }

  /**
   * Public check behind the receipt QR. Genuine = on the ledger, and the
   * intake record here still produces the fingerprint registered there
   * (a sold part carries its parent's). Never reveals the owner.
   */
  async verify(id: string): Promise<ReceiptVerificationDto> {
    const none: ReceiptVerificationDto = {
      genuine: false,
      produce: null,
      quantity: null,
      site: null,
      status: null,
      expiresOn: null,
      expired: false,
      issuedAt: null,
      partOfLargerReceipt: false,
    };
    if (!RECEIPT_ID.test(id)) return none;
    const [row, onChain, now] = await Promise.all([
      this.receipts.findOneBy({ id }),
      this.registry().getReceipt(id),
      this.clock.now(),
    ]);
    if (!row || onChain.status === 0n) return none;
    const root = row.parentId
      ? await this.receipts.findOneBy({ id: row.parentId })
      : row;
    if (!root || intakeFingerprint(root) !== onChain.detailsHash) return none;

    const site = await this.sites.findOneBy({ id: row.siteId });
    const produce = this.catalog.produceTypes.get(row.produceCode);
    const unit = produce ? this.catalog.units.get(produce.unitCode) : undefined;
    return {
      genuine: true,
      produce: {
        code: row.produceCode,
        name: produce?.name ?? row.produceCode,
        nameBn: produce?.nameBn ?? row.produceCode,
        unit: unit?.symbol ?? '',
        unitBn: unit?.symbolBn ?? '',
      },
      quantity: Number(onChain.quantity),
      site: site
        ? { name: site.name, district: districtName(site.districtCode) }
        : null,
      status: row.status,
      expiresOn: row.expiresOn,
      expired: isPastDay(row.expiresOn, now),
      issuedAt: row.issuedAt,
      partOfLargerReceipt: row.parentId !== null,
    };
  }

  // --- Helpers ---

  /** Bags, moisture (one decimal place, 0-100), bay and notes in canonical form. */
  private intake(
    dto: {
      bagCount?: number | null;
      moisturePercent?: unknown;
      storageBay?: string | null;
      notes?: string | null;
    },
    problems: Problem[],
  ): IntakeValues {
    let moisture: string | null = null;
    if (
      dto.moisturePercent !== undefined &&
      dto.moisturePercent !== null &&
      dto.moisturePercent !== ''
    ) {
      const m = normaliseDecimal(dto.moisturePercent, 1, 0, 100, {
        key: 'moisturePercent',
        label: 'Moisture',
        labelBn: 'আর্দ্রতা',
      });
      if (typeof m === 'string') moisture = m;
      else problems.push(m.problem);
    }
    return {
      bagCount: dto.bagCount ?? null,
      moisturePercent: moisture,
      storageBay: dto.storageBay ?? null,
      notes: dto.notes ?? null,
    };
  }

  private async registeredSite(id: string): Promise<WarehouseSite> {
    const site = await this.sites.findOneBy({ id });
    if (!site || site.status !== 'registered') {
      throw new NotFoundException({
        message: 'Site not found',
        code: ErrorCode.SITE_NOT_FOUND,
      });
    }
    return site;
  }

  /**
   * The receipt number (its first characters are enough, as printed), or
   * the owner found as a person.
   */
  private searchReceipts(
    qb: SelectQueryBuilder<WarehouseReceipt>,
    q: string | undefined,
  ): void {
    const text = (q ?? '').trim();
    if (!text) return;
    const number = receiptNumberRange(text);
    const owner = this.search.condition('r.owner_id', text, 'Owner');
    qb.andWhere(
      new Brackets((b) => {
        b.where('1 = 0');
        if (number) {
          b.orWhere('(r.id >= :idFrom AND r.id < :idTo)', number);
        }
        if (owner) b.orWhere(owner.sql, owner.params);
      }),
    );
  }

  /**
   * The sites someone works at, for those who see only theirs: an
   * operator's one (or none), an inspector's any number. Null for everyone
   * else.
   */
  private async ownSites(actor: AuthUser): Promise<string[] | null> {
    if (actor.role === Role.WAREHOUSE) {
      const site = await this.siteOf(actor.id);
      return site ? [site] : [];
    }
    if (actor.role === Role.INSPECTOR) {
      const rows = await this.inspectors.find({
        where: { inspectorId: actor.id, assigned: true },
        select: { siteId: true },
      });
      return rows.map((r) => r.siteId);
    }
    return null;
  }

  private async siteOf(operatorId: string): Promise<string | null> {
    const row = await this.operators.findOne({
      where: { operatorId, siteId: Not(IsNull()) },
      select: { operatorId: true, siteId: true },
    });
    return row?.siteId ?? null;
  }

  /** The receipt, if the actor operates the site that issued it. */
  private async siteReceipt(
    actor: AuthUser,
    id: string,
  ): Promise<WarehouseReceipt> {
    const receipt = await this.load(id);
    if ((await this.siteOf(actor.id)) !== receipt.siteId) {
      throw new ForbiddenException({
        message: 'Only an operator of the issuing site can do this',
        code: ErrorCode.NOT_ISSUING_SITE_OPERATOR,
      });
    }
    return receipt;
  }

  private async load(id: string): Promise<WarehouseReceipt> {
    const receipt = RECEIPT_ID.test(id)
      ? await this.receipts.findOneBy({ id })
      : null;
    if (!receipt || receipt.status === ReceiptStatus.SUBMITTED) {
      throw new NotFoundException({
        message: 'Receipt not found',
        code: ErrorCode.RECEIPT_NOT_FOUND,
      });
    }
    return receipt;
  }

  /**
   * Office staff see every receipt; operators and inspectors their sites';
   * sellers and buyers the ones they own.
   */
  private async scope(
    actor: AuthUser,
    qb: SelectQueryBuilder<WarehouseReceipt>,
  ): Promise<void> {
    if (STAFF.has(actor.role)) return;
    const mine = await this.ownSites(actor);
    if (mine) {
      qb.andWhere('r.site_id IN (:...sites)', { sites: orNone(mine) });
      return;
    }
    // A seller and a buyer (or someone who is both) see what they own.
    qb.andWhere('r.owner_id = :me', { me: actor.id });
  }

  private registry(): ReceiptContract {
    return this.contracts.get('WarehouseReceipt');
  }

  private async send(
    actor: AuthUser,
    build: (c: ReceiptContract) => Promise<ContractTransaction>,
  ) {
    const result = await this.tx.send(
      actor.keyIndex,
      'WarehouseReceipt',
      build,
    );
    await this.applier.apply(result);
    return result;
  }

  private async siteDtos(rows: WarehouseSite[]): Promise<SiteDto[]> {
    if (rows.length === 0) return [];
    const ids = In(rows.map((s) => s.id));
    const [ops, checkers] = await Promise.all([
      this.operators.find({ where: { siteId: ids } }),
      this.inspectors.find({ where: { siteId: ids, assigned: true } }),
    ]);
    const names = await this.people.names([
      ...ops.map((o) => o.operatorId),
      ...checkers.map((i) => i.inspectorId),
    ]);
    return rows.map((s) => ({
      id: s.id,
      name: s.name,
      districtCode: s.districtCode,
      districtName: districtName(s.districtCode),
      address: s.address,
      storageType: s.storageType,
      capacityKg: s.capacityKg,
      status: s.status,
      closed: s.closed,
      closedAt: s.closedAt,
      operators: ops
        .filter((o) => o.siteId === s.id)
        .map((o) => ({
          id: o.operatorId,
          name: names.get(o.operatorId) ?? '',
        })),
      inspectors: checkers
        .filter((i) => i.siteId === s.id)
        .map((i) => ({
          id: i.inspectorId,
          name: names.get(i.inspectorId) ?? '',
        })),
    }));
  }

  /** One query each for sites and names, whatever the page size. */
  private async dtos(rows: WarehouseReceipt[]): Promise<ReceiptDto[]> {
    if (rows.length === 0) return [];
    const [sites, now] = await Promise.all([
      this.sites.find({
        where: { id: In([...new Set(rows.map((r) => r.siteId))]) },
        select: { id: true, name: true },
      }),
      this.clock.now(),
    ]);
    const siteName = new Map(sites.map((s) => [s.id, s.name]));
    const names = await this.people.names(rows.map((r) => r.ownerId));
    return rows.map((r) => {
      const produce = this.catalog.produceTypes.get(r.produceCode);
      const unit = produce
        ? this.catalog.units.get(produce.unitCode)
        : undefined;
      return {
        id: r.id,
        site: { id: r.siteId, name: siteName.get(r.siteId) ?? '' },
        // A receipt a site issued is the depositing seller's; a part split
        // off by a sale is its buyer's.
        owner: {
          kind: r.parentId ? ('buyer' as const) : ('seller' as const),
          id: r.ownerId,
          name: names.get(r.ownerId) ?? '',
        },
        produce: {
          code: r.produceCode,
          name: produce?.name ?? r.produceCode,
          unit: unit?.symbol ?? '',
          unitBn: unit?.symbolBn ?? '',
        },
        quantity: r.quantity,
        originalQuantity: r.originalQuantity,
        status: r.status,
        parentId: r.parentId,
        intake: {
          bagCount: r.bagCount,
          moisturePercent: r.moisturePercent,
          storageBay: r.storageBay,
          intakeDate: r.intakeDate,
          notes: r.notes,
        },
        expiresOn: r.expiresOn,
        expired: isPastDay(r.expiresOn, now),
        issuedAt: r.issuedAt,
        collectedAt: r.collectedAt,
        detailsHash: r.detailsHash,
        verifyUrl: this.verifyUrl(r.id),
      };
    });
  }
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

/** A list for `IN (...)`: never empty, matching nothing when it would be. */
const orNone = (ids: string[]): string[] => (ids.length ? ids : [ZERO_UUID]);

function districtName(code: string): string {
  return isDistrictCode(code) ? BD_DISTRICTS[code].name : code;
}

function invalid(problems: Problem[]) {
  return new UnprocessableEntityException({
    message: 'Some details are not valid',
    code: ErrorCode.INVALID_DETAILS,
    details: { problems },
  });
}

export function siteFingerprint(
  s: Pick<
    WarehouseSite,
    'id' | 'name' | 'districtCode' | 'address' | 'storageType' | 'capacityKg'
  >,
): string {
  return fingerprint('warehouse.site', {
    v: 1,
    siteId: s.id,
    name: s.name,
    districtCode: s.districtCode,
    address: s.address,
    storageType: s.storageType,
    capacityKg: s.capacityKg,
  });
}

/** The receipt's detailsHash: the intake record, bound to receipt, depositing seller and site. */
export function intakeFingerprint(
  r: Pick<
    WarehouseReceipt,
    | 'id'
    | 'ownerId'
    | 'siteId'
    | 'produceCode'
    | 'originalQuantity'
    | 'bagCount'
    | 'moisturePercent'
    | 'storageBay'
    | 'intakeDate'
    | 'notes'
  >,
): string {
  return fingerprint('warehouse.intake', {
    v: 3,
    receiptId: r.id,
    sellerId: r.ownerId,
    siteId: r.siteId,
    produceCode: r.produceCode,
    quantity: r.originalQuantity,
    bagCount: r.bagCount,
    moisturePercent: r.moisturePercent,
    storageBay: r.storageBay,
    intakeDate: r.intakeDate,
    notes: r.notes,
  });
}

export function recheckFingerprint(
  c: Pick<
    ReceiptRecheck,
    | 'receiptId'
    | 'checkedOn'
    | 'newExpiresOn'
    | 'bagCount'
    | 'moisturePercent'
    | 'storageBay'
    | 'notes'
  >,
): string {
  return fingerprint('warehouse.recheck', {
    v: 1,
    receiptId: c.receiptId,
    checkedOn: c.checkedOn,
    newExpiresOn: c.newExpiresOn,
    bagCount: c.bagCount,
    moisturePercent: c.moisturePercent,
    storageBay: c.storageBay,
    notes: c.notes,
  });
}

/** Receipts that still hold goods at the site (a re-check can be due). */
const HELD = [ReceiptStatus.ISSUED, ReceiptStatus.LISTED, ReceiptStatus.SOLD];

/**
 * The ids a typed receipt number stands for: "WR-3F9A2C1B", "0x3f9a2c1b"
 * or the bare hex, as a range on the primary key (its first 6 to 64 hex
 * characters). Null when the text is not a number.
 */
export function receiptNumberRange(
  text: string,
): { idFrom: string; idTo: string } | null {
  const hex = text.trim().toLowerCase().replace(/^wr-?/, '').replace(/^0x/, '');
  if (!/^[0-9a-f]{6,64}$/.test(hex)) return null;
  const from = `0x${hex}`;
  // Just past every id starting with these characters ("g" follows every hex digit).
  return { idFrom: from, idTo: `${from}g` };
}

function siteClosed(): ConflictException {
  return new ConflictException({
    message: 'This site is closed: it takes no new goods or operators',
    code: ErrorCode.SITE_CLOSED,
  });
}

/** A unique-name clash, as the error the client reads; null for anything else. */
function nameTaken(error: unknown): ConflictException | null {
  return (error as { driverError?: { code?: string } }).driverError?.code ===
    '23505'
    ? new ConflictException({
        message: 'A site with this name already exists',
        code: ErrorCode.SITE_NAME_EXISTS,
      })
    : null;
}

/** Who may deposit goods for a receipt: a verified seller, on the ledger. */
function isDepositor(u: User | null): u is User {
  return (
    !!u &&
    holdsRole(u, Role.SELLER) &&
    u.status === ParticipantStatus.VERIFIED &&
    u.chainState === ChainState.CONFIRMED
  );
}
