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
  type EntityManager,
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
import { poishaToTaka } from '../../blockchain/utils/money';
import { shareOf } from '../payouts/expected-payable';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { fingerprint } from '../../blockchain/utils/fingerprint';
import { uuidToBytes32, ZERO_BYTES32 } from '../../blockchain/utils/ids';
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
import { Product } from '../products/entities/product.entity';
import { PersonRefDto } from '../../common/dto/refs.dto';
import { normalisePhone } from '../participants/id-check/id-check';
import { PeopleNames } from '../users/people-names';
import { PersonalDetailsCodec } from '../users/personal-details.codec';
import { ChainState, User } from '../users/entities/user.entity';
import { PersonSearch } from '../users/person-search';
import { Lender } from '../lenders/entities/lender.entity';
import { actsForLender, lenderSeenBy } from '../lenders/lender-side';
import { holdsRole, ParticipantStatus, Role } from '../users/roles';
import type {
  CreateSiteDto,
  ExpectedPayableDto,
  IssueReceiptDto,
  ListLotsQueryDto,
  ListReceiptsQueryDto,
  ListSitesQueryDto,
  LotDto,
  QcRefDto,
  RecheckDto,
  ReceiptDetailDto,
  ReceiptDto,
  ReceiptVerificationDto,
  SiteDto,
  UpdateSiteDto,
} from './dto/warehouse.dto';
import { QcStatus, QualityCheck } from './entities/quality-check.entity';
import { ReceiptRecheck } from './entities/receipt-recheck.entity';
import { WarehouseInspector } from './entities/warehouse-inspector.entity';
import { WarehouseOperator } from './entities/warehouse-operator.entity';
import { LOT_KG, LotUnit, UNITS_PER_LOT } from './entities/lot-unit.entity';
import {
  type LotPlacement,
  WarehouseReceipt,
} from './entities/warehouse-receipt.entity';
import { WarehouseSite } from './entities/warehouse-site.entity';
import {
  checkReadings,
  intakeValues,
  invalid,
  isDepositor,
} from './intake-checks';
import { isLoanPurpose, purposeAllowed } from './receipt-purpose';
import {
  PURPOSE_ORDER,
  RECEIPT_ID,
  ReceiptPurpose,
  ReceiptStatus,
} from './warehouse.enums';
import { ErrorCode } from '../../common/errors/error-code';
import { type Problem, problem } from '../../common/errors/problem';

const STAFF: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
  Role.OUTPUT,
]);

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
    @InjectRepository(QualityCheck)
    private readonly qualityChecks: Repository<QualityCheck>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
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
      lotCount: dto.lotCount,
      capacityKg: dto.lotCount * LOT_KG,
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
    const lotCount = dto.lotCount ?? site.lotCount;
    if (lotCount < site.lotCount) {
      const [{ highest }] = await this.sites.manager.query<
        Array<{ highest: number | null }>
      >(
        'SELECT MAX("lot") AS "highest" FROM "lot_units" WHERE "site_id" = $1',
        [id],
      );
      if (highest !== null && lotCount < highest) {
        throw new ConflictException({
          message: `Lot ${highest} still holds crop: the site needs at least ${highest} lots`,
          code: ErrorCode.LOTS_IN_USE,
          details: { highest },
        });
      }
    }
    const next: WarehouseSite = Object.assign(this.sites.create(), site, {
      name: dto.name ?? site.name,
      districtCode: dto.districtCode ?? site.districtCode,
      address: dto.address ?? site.address,
      storageType: dto.storageType ?? site.storageType,
      lotCount,
      capacityKg: lotCount * LOT_KG,
    });
    next.detailsHash = siteFingerprint(next);
    if (next.detailsHash === site.detailsHash) return this.site(actor, id);
    const fields = (s: WarehouseSite) => ({
      name: s.name,
      districtCode: s.districtCode,
      address: s.address,
      storageType: s.storageType,
      lotCount: s.lotCount,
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

  /**
   * A site's lot register, lot by lot: each filled unit's receipt, product
   * and holder (staff see names). Searching or filtering by product keeps
   * the lots holding a unit that matches, whole.
   */
  async lots(
    actor: AuthUser,
    siteId: string,
    q: ListLotsQueryDto,
  ): Promise<Paginated<LotDto>> {
    const site = await this.sites.findOneBy({ id: siteId });
    const mine = await this.ownSites(actor);
    if (!site || (mine && !mine.includes(siteId))) {
      throw new NotFoundException({
        message: 'Site not found',
        code: ErrorCode.SITE_NOT_FOUND,
      });
    }
    let numbers: number[];
    if (q.q?.trim() || q.productCode) {
      const qb = this.receipts
        .createQueryBuilder('r')
        .select('r.id', 'id')
        .where('r.site_id = :site', { site: siteId });
      if (q.productCode)
        qb.andWhere('r.product_code = :pc', { pc: q.productCode });
      this.searchLots(qb, q.q);
      const matching = (await qb.getRawMany<{ id: string }>()).map((r) => r.id);
      const rows = await this.receipts.manager.query<Array<{ lot: number }>>(
        `SELECT DISTINCT "lot" FROM "lot_units"
          WHERE "site_id" = $1 AND "receipt_id" = ANY($2)
          ORDER BY "lot"`,
        [siteId, matching],
      );
      numbers = rows.map((r) => r.lot);
    } else {
      numbers = Array.from({ length: site.lotCount }, (_, i) => i + 1);
    }
    const shown = numbers.slice(q.skip, q.skip + q.limit);
    const units = await this.receipts.manager.query<
      Array<{
        lot: number;
        unit: number;
        receipt_id: string;
        product_code: string;
        owner_id: string;
        status: string;
        unit_kg: number;
      }>
    >(
      `SELECT u."lot", u."unit", u."receipt_id", u."product_code", r."owner_id", r."status", r."unit_kg"
         FROM "lot_units" u JOIN "warehouse_receipts" r ON r."id" = u."receipt_id"
        WHERE u."site_id" = $1 AND u."lot" = ANY($2)
        ORDER BY u."lot", u."unit"`,
      [siteId, shown],
    );
    const codes = [...new Set(units.map((u) => u.product_code))];
    const [names, products] = await Promise.all([
      this.people.names(units.map((u) => u.owner_id)),
      codes.length
        ? this.products.find({
            where: { code: In(codes) },
            select: { code: true, name: true, nameBn: true },
          })
        : Promise.resolve([]),
    ]);
    const productOf = new Map(products.map((p) => [p.code, p]));
    const data = shown.map((lot) => ({
      lot,
      units: units
        .filter((u) => u.lot === lot)
        .map((u) => {
          const p = productOf.get(u.product_code);
          return {
            unit: u.unit,
            receiptId: u.receipt_id,
            kg: u.unit_kg,
            product: {
              code: u.product_code,
              name: p?.name ?? u.product_code,
              nameBn: p?.nameBn ?? u.product_code,
            },
            owner: { id: u.owner_id, name: names.get(u.owner_id) ?? '' },
            pending: u.status === 'submitted',
          };
        }),
    }));
    return new Paginated(data, numbers.length, q);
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
   * The verified seller with this phone number, for an inspector checking
   * their crop or an operator taking it in: the seller is at the counter and
   * gives it. Only an exact number matches, and only the name comes back.
   */
  async depositor(actor: AuthUser, phone: string): Promise<PersonRefDto> {
    if (!(await this.ownSites(actor))?.length) {
      throw new UnprocessableEntityException({
        message: 'You are not assigned to a warehouse site',
        code:
          actor.role === Role.INSPECTOR
            ? ErrorCode.NOT_SITE_INSPECTOR
            : ErrorCode.NOT_SITE_OPERATOR,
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

  /**
   * An operator takes in crop a seller brought with an inspector's QC of
   * their own site: the receipt is issued at once for the QC's product,
   * weight and readings, and the crop goes into the site's lots (partly
   * filled lots first). The QC is used up; one QC, one receipt.
   */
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
    const qcId = dto.qualityCheckId.toLowerCase();
    const qc = await this.qualityChecks.findOneBy({ id: qcId });
    if (!qc || qc.status === QcStatus.SUBMITTED || qc.siteId !== siteId) {
      throw new NotFoundException({
        message: 'No QC of your site has this number',
        code: ErrorCode.QC_NOT_FOUND,
      });
    }
    if (qc.status !== QcStatus.ISSUED) {
      throw new ConflictException({
        message: 'This QC was already used or withdrawn',
        code: ErrorCode.QC_NOT_OPEN,
        details: { status: qc.status },
      });
    }
    const today = bdDate(await this.clock.now());
    if (qc.validUntil < today) {
      throw new ConflictException({
        message: `This QC could be taken in until ${qc.validUntil}`,
        code: ErrorCode.QC_EXPIRED,
        details: { validUntil: qc.validUntil },
      });
    }
    const seller = await this.users.findOneBy({ id: qc.sellerId });
    if (!isDepositor(seller)) {
      throw new UnprocessableEntityException({
        message: 'Receipts are issued only to a verified seller',
        code: ErrorCode.SELLER_NOT_FOUND,
      });
    }

    const problems: Problem[] = [];
    if (dto.intakeDate > today) {
      problems.push(
        problem(
          ErrorCode.INTAKE_IN_FUTURE,
          'intakeDate cannot be in the future',
        ),
      );
    }
    if (dto.intakeDate < qc.checkedOn) {
      problems.push(
        problem(
          ErrorCode.INTAKE_BEFORE_CHECK,
          `intakeDate cannot be before the QC's day, ${qc.checkedOn}`,
          { checkedOn: qc.checkedOn },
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
    const intake = intakeValues(
      {
        bagCount: qc.bagCount,
        moisturePercent: qc.moisturePercent,
        notes: dto.notes,
      },
      problems,
    );
    if (problems.length > 0) throw invalid(problems);

    const receipt = await this.receipts.manager.transaction(async (m) => {
      const id = `0x${randomBytes(32).toString('hex')}`;
      // Whole units of the inspector's size: none is part full.
      const placed = await placeInUnits(m, siteId, qc.quantity / qc.unitKg);
      const row = m.create(WarehouseReceipt, {
        id,
        siteId,
        ownerId: qc.sellerId,
        produceCode: qc.produceCode,
        productCode: qc.productCode,
        quantity: qc.quantity,
        originalQuantity: qc.quantity,
        unitKg: qc.unitKg,
        status: ReceiptStatus.SUBMITTED,
        qualityCheckId: qc.id,
        readings: qc.readings,
        placements: placed,
        ...intake,
        intakeDate: dto.intakeDate,
        expiresOn: dto.expiresOn,
        issuedById: actor.id,
      });
      row.detailsHash = intakeFingerprint(row);
      await m.insert(WarehouseReceipt, row);
      await m.insert(
        LotUnit,
        placed.flatMap((p) =>
          p.units.map((unit) => ({
            siteId,
            lot: p.lot,
            unit,
            receiptId: id,
            productCode: qc.productCode,
          })),
        ),
      );
      return row;
    });

    try {
      await this.send(actor, (c) =>
        c.recordIntake.populateTransaction(
          receipt.id,
          qc.id,
          bdDayEnd(dto.expiresOn),
          receipt.detailsHash,
        ),
      );
    } catch (error) {
      // Its lot places go with it.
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
    const product = receipt.productCode
      ? await this.products.findOneBy({ code: receipt.productCode })
      : null;
    // The crop must still meet its product's limits to stay stored as it.
    const readings = product
      ? checkReadings(product, dto.readings ?? [], problems)
      : [];
    const values = intakeValues(dto, problems);
    if (problems.length > 0) throw invalid(problems);
    const waiting = await this.rechecks.existsBy({
      receiptId: id,
      status: In(['submitted', 'pending']),
    });
    if (waiting) {
      throw new ConflictException({
        message: 'A re-check of this receipt already waits for an inspector',
        code: ErrorCode.RECHECK_PENDING,
      });
    }

    const recheck = this.rechecks.create({
      receiptId: id,
      checkedOn: dto.checkedOn,
      newExpiresOn: dto.newExpiresOn,
      readings,
      ...values,
      status: 'submitted',
      checkedById: actor.id,
    });
    recheck.recheckHash = recheckFingerprint(recheck);
    await this.rechecks.insert(recheck);
    try {
      await this.send(actor, (c) =>
        c.recordRecheck.populateTransaction(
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

  /** An inspector of the site confirms the waiting re-check: the term is extended. */
  async confirmRecheck(actor: AuthUser, id: string): Promise<ReceiptDetailDto> {
    await this.waitingRecheck(actor, id);
    await this.send(actor, (c) => c.confirmRecheck.populateTransaction(id));
    return this.findOne(actor, id);
  }

  /** An inspector of the site rejects the waiting re-check, saying why: the term stays. */
  async rejectRecheck(
    actor: AuthUser,
    id: string,
    reason: string,
  ): Promise<ReceiptDetailDto> {
    const recheck = await this.waitingRecheck(actor, id);
    await this.send(actor, (c) =>
      c.rejectRecheck.populateTransaction(
        id,
        fingerprint('warehouse.recheck-rejection', {
          v: 1,
          recheckHash: recheck.recheckHash,
          reason,
        }),
      ),
    );
    await this.rechecks.update({ id: recheck.id }, { rejectionReason: reason });
    return this.findOne(actor, id);
  }

  async list(
    actor: AuthUser,
    q: ListReceiptsQueryDto,
  ): Promise<Paginated<ReceiptDto>> {
    const qb = this.receipts
      .createQueryBuilder('r')
      .where("r.status <> 'submitted'");
    if (q.lenderHeld) {
      // The lender's own section: only what it holds.
      const lender = await lenderSeenBy(this.receipts.manager, actor);
      qb.andWhere('r.owner_id = :lender', { lender: lender ?? ZERO_UUID });
    } else {
      await this.scope(actor, qb);
    }
    if (q.siteId) qb.andWhere('r.site_id = :sid', { sid: q.siteId });
    if (q.status) qb.andWhere('r.status = :st', { st: q.status });
    if (q.purpose) qb.andWhere('r.purpose = :pp', { pp: q.purpose });
    if (q.recheckPending) {
      qb.andWhere(
        `EXISTS (SELECT 1 FROM "receipt_rechecks" c WHERE c."receipt_id" = r."id" AND c."status" = 'pending')`,
      );
    }
    if (q.expiresBy) {
      // Receipts that still hold goods at the site (a re-check can be due).
      qb.andWhere('r.status = :held', { held: ReceiptStatus.ISSUED }).andWhere(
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

  /**
   * The holder says what their crop is for: For Sale, a New Loan against it,
   * or settling a WeGro loan with it. Only crop for sale can be sold or
   * collected; only a seller may pledge crop for a loan.
   */
  async choosePurpose(
    actor: AuthUser,
    id: string,
    purpose: ReceiptPurpose,
  ): Promise<ReceiptDetailDto> {
    const receipt = await this.receipts.findOneBy({ id });
    if (!receipt || receipt.ownerId !== actor.id) {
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
    if (!purposeAllowed(receipt.purpose, purpose)) {
      throw new ConflictException({
        message: `This receipt can't go from ${receipt.purpose} to ${purpose}`,
        code: ErrorCode.PURPOSE_NOT_ALLOWED,
        details: { from: receipt.purpose, to: purpose },
      });
    }
    if (isLoanPurpose(purpose) && !holdsRole(actor, Role.SELLER)) {
      throw new ForbiddenException({
        message: 'Only a seller may pledge crop for a loan',
        code: ErrorCode.PURPOSE_LOAN_SELLERS_ONLY,
      });
    }
    const [loan] = await this.receipts.manager.query<unknown[]>(
      `SELECT 1 FROM "loans"
        WHERE "receipt_id" = $1 AND "status" IN ('submitted', 'applied', 'active')
        LIMIT 1`,
      [id],
    );
    if (loan) {
      throw new ConflictException({
        message:
          'This receipt is held for a loan: it stays a New Loan until the loan is closed',
        code: ErrorCode.LOAN_OPEN,
      });
    }
    const [held] = await this.receipts.manager.query<
      Array<{
        orders: string | null;
        trades: string | null;
        releases: string | null;
      }>
    >(
      `SELECT
         (SELECT SUM("remaining") FROM "orders"
           WHERE "receipt_id" = $1 AND "status" IN ('submitted', 'open')) AS "orders",
         (SELECT SUM("quantity") FROM "trades"
           WHERE "receipt_id" = $1 AND "status" = 'awaiting_payment') AS "trades",
         (SELECT SUM("quantity") FROM "releases"
           WHERE "receipt_id" = $1
             AND "status" IN ('submitted', 'requested', 'handed_over', 'disputed')) AS "releases"`,
      [id],
    );
    const locked = Number(held?.orders ?? 0);
    const awaitingPayment = Number(held?.trades ?? 0);
    const releasing = Number(held?.releases ?? 0);
    if (locked > 0 || awaitingPayment > 0 || releasing > 0) {
      throw new ConflictException({
        message:
          'Cancel its sell orders and collection request, and wait for its sales to be paid, before changing what this crop is for',
        code: ErrorCode.PURPOSE_PARTS_HELD,
        details: { heldForOrders: locked, awaitingPayment, releasing },
      });
    }
    await this.send(actor, (c) =>
      c.choosePurpose.populateTransaction(id, PURPOSE_ORDER.indexOf(purpose)),
    );
    return this.findOne(actor, id);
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
    const deciders = await this.people.names(
      rechecks.flatMap((c) => (c.decidedById ? [c.decidedById] : [])),
    );
    const actsForHolder =
      receipt.ownerId === actor.id ||
      (await actsForLender(this.receipts.manager, actor, receipt.ownerId));
    return Object.assign(dto, {
      actsForHolder,
      rechecks: rechecks.map((c) => ({
        checkedOn: c.checkedOn,
        newExpiresOn: c.newExpiresOn,
        bagCount: c.bagCount,
        moisturePercent: c.moisturePercent,
        notes: c.notes,
        readings: c.readings,
        status: c.status,
        decidedBy: c.decidedById
          ? { id: c.decidedById, name: deciders.get(c.decidedById) ?? '' }
          : null,
        decidedAt: c.decidedAt,
        rejectionReason: c.rejectionReason,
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
      product: null,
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
    if (
      !root ||
      intakeFingerprint(root, await this.depositorOf(root)) !==
        onChain.detailsHash
    )
      return none;

    const [site, product] = await Promise.all([
      this.sites.findOneBy({ id: row.siteId }),
      row.productCode
        ? this.products.findOneBy({ code: row.productCode })
        : Promise.resolve(null),
    ]);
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
      product: product
        ? { code: product.code, name: product.name, nameBn: product.nameBn }
        : null,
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

  /** The actor must inspect at the site. */
  private async inspectsAt(actor: AuthUser, siteId: string): Promise<void> {
    const covers = await this.inspectors.existsBy({
      inspectorId: actor.id,
      siteId,
      assigned: true,
    });
    if (!covers) {
      throw new ForbiddenException({
        message: 'You do not inspect at the site of this receipt',
        code: ErrorCode.NOT_SITE_INSPECTOR,
      });
    }
  }

  /** The re-check waiting on the ledger for a receipt at a site the actor inspects. */
  private async waitingRecheck(
    actor: AuthUser,
    id: string,
  ): Promise<ReceiptRecheck> {
    const receipt = await this.load(id);
    await this.inspectsAt(actor, receipt.siteId);
    const recheck = await this.rechecks.findOneBy({
      receiptId: id,
      status: 'pending',
    });
    if (!recheck) {
      throw new ConflictException({
        message: 'No re-check of this receipt waits for an inspector',
        code: ErrorCode.NO_RECHECK_PENDING,
      });
    }
    return recheck;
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
  /** The register's search: a holder or receipt number, or a product by words of its name or its code. */
  private searchLots(
    qb: SelectQueryBuilder<WarehouseReceipt>,
    q: string | undefined,
  ): void {
    const text = (q ?? '').trim();
    if (!text) return;
    const number = receiptNumberRange(text);
    const owner = this.search.condition('r.owner_id', text, 'Owner');
    const words = searchWords(text);
    qb.andWhere(
      new Brackets((b) => {
        b.where(
          `r.product_code IN (SELECT p.code FROM products p WHERE p.code = :lotCode${
            words.length
              ? ` OR (${words
                  .map((_, i) => `(p.name ~* :lw${i} OR p.name_bn ~* :lw${i})`)
                  .join(' AND ')})`
              : ''
          })`,
          {
            lotCode: text.toUpperCase(),
            ...Object.fromEntries(
              words.map((w, i) => [`lw${i}`, wordPattern(w)]),
            ),
          },
        );
        if (number) {
          b.orWhere('(r.id >= :idFrom AND r.id < :idTo)', number);
        }
        if (owner) b.orWhere(owner.sql, owner.params);
      }),
    );
  }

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

  /** Who brought the crop in: the seller on its QC (its holder may have changed). */
  private async depositorOf(root: WarehouseReceipt): Promise<string> {
    const qc = root.qualityCheckId
      ? await this.qualityChecks.findOneBy({ id: root.qualityCheckId })
      : null;
    return qc?.sellerId ?? root.ownerId;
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
    // A seller and a buyer (or someone who is both) see what they own; a
    // bank's staff also what their bank holds.
    const lender = await lenderSeenBy(this.receipts.manager, actor);
    qb.andWhere('r.owner_id IN (:...owners)', {
      owners: lender ? [actor.id, lender] : [actor.id],
    });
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
    const [names, used] = await Promise.all([
      this.people.names([
        ...ops.map((o) => o.operatorId),
        ...checkers.map((i) => i.inspectorId),
      ]),
      this.sites.manager.query<Array<{ site_id: string; used: string }>>(
        `SELECT "site_id", COUNT(*) AS "used" FROM "lot_units"
          WHERE "site_id" = ANY($1) GROUP BY "site_id"`,
        [rows.map((s) => s.id)],
      ),
    ]);
    const usedAt = new Map(used.map((u) => [u.site_id, Number(u.used)]));
    return rows.map((s) => ({
      id: s.id,
      name: s.name,
      districtCode: s.districtCode,
      districtName: districtName(s.districtCode),
      address: s.address,
      storageType: s.storageType,
      capacityKg: s.capacityKg,
      lotCount: s.lotCount,
      unitsUsed: usedAt.get(s.id) ?? 0,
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
    const codes = [
      ...new Set(rows.map((r) => r.productCode).filter((c) => c !== null)),
    ];
    const qcIds = [
      ...new Set(rows.map((r) => r.qualityCheckId).filter((c) => c !== null)),
    ];
    const qcs = qcIds.length
      ? await this.qualityChecks.find({
          where: { id: In(qcIds) },
          select: { id: true, inspectorId: true, checkedOn: true },
        })
      : [];
    const qcOf = new Map(qcs.map((q) => [q.id, q]));
    const [names, products] = await Promise.all([
      this.people.names([
        ...rows.map((r) => r.ownerId),
        ...qcs.map((q) => q.inspectorId),
      ]),
      codes.length
        ? this.products.find({
            where: { code: In(codes) },
            select: { code: true, name: true, nameBn: true },
          })
        : Promise.resolve([]),
    ]);
    const productOf = new Map(products.map((p) => [p.code, p]));
    // Crop a lender holds: WeGro's from a settlement, a bank's from a default.
    const lenders = await this.receipts.manager.find(Lender, {
      where: { id: In([...new Set(rows.map((r) => r.ownerId))]) },
      select: { id: true, name: true, nameBn: true },
    });
    const lenderOf = new Map(lenders.map((l) => [l.id, l]));
    const units = await this.receipts.manager.query<
      Array<{ receipt_id: string; lot: number; unit: number }>
    >(
      `SELECT "receipt_id", "lot", "unit" FROM "lot_units"
        WHERE "receipt_id" = ANY($1) ORDER BY "lot", "unit"`,
      [rows.map((r) => r.id)],
    );
    const waiting = new Set(
      (
        await this.receipts.manager.query<Array<{ receipt_id: string }>>(
          `SELECT "receipt_id" FROM "receipt_rechecks"
            WHERE "receipt_id" = ANY($1) AND "status" = 'pending'`,
          [rows.map((r) => r.id)],
        )
      ).map((c) => c.receipt_id),
    );
    // Kilograms held for sell orders, and the open collection request.
    const ids = rows.map((r) => r.id);
    const [held, sold, releases] = await Promise.all([
      this.receipts.manager.query<Array<{ receipt_id: string; kg: string }>>(
        `SELECT "receipt_id", SUM("remaining") AS "kg" FROM "orders"
          WHERE "receipt_id" = ANY($1) AND "status" IN ('submitted', 'open')
          GROUP BY "receipt_id"`,
        [ids],
      ),
      this.receipts.manager.query<Array<{ receipt_id: string; kg: string }>>(
        `SELECT "receipt_id", SUM("quantity") AS "kg" FROM "trades"
          WHERE "receipt_id" = ANY($1) AND "status" = 'awaiting_payment'
          GROUP BY "receipt_id"`,
        [ids],
      ),
      this.receipts.manager.query<
        Array<{ receipt_id: string; id: string; quantity: number }>
      >(
        `SELECT "receipt_id", "id", "quantity" FROM "releases"
          WHERE "receipt_id" = ANY($1)
            AND "status" IN ('requested', 'handed_over', 'disputed')`,
        [ids],
      ),
    ]);
    const heldOf = new Map(held.map((h) => [h.receipt_id, Number(h.kg)]));
    const soldOf = new Map(sold.map((h) => [h.receipt_id, Number(h.kg)]));
    const releaseOf = new Map(releases.map((r) => [r.receipt_id, r]));
    const heldIn = new Map<string, LotPlacement[]>();
    for (const u of units) {
      const places = heldIn.get(u.receipt_id) ?? [];
      const last = places.at(-1);
      if (last?.lot === u.lot) last.units.push(u.unit);
      else places.push({ lot: u.lot, units: [u.unit] });
      heldIn.set(u.receipt_id, places);
    }
    return rows.map((r) => {
      const product = r.productCode ? productOf.get(r.productCode) : undefined;
      const produce = this.catalog.produceTypes.get(r.produceCode);
      const unit = produce
        ? this.catalog.units.get(produce.unitCode)
        : undefined;
      return {
        id: r.id,
        site: { id: r.siteId, name: siteName.get(r.siteId) ?? '' },
        // A receipt a site issued is the depositing seller's; a part split
        // off by a sale is its buyer's.
        owner: lenderOf.has(r.ownerId)
          ? {
              kind: 'lender' as const,
              id: r.ownerId,
              name: lenderOf.get(r.ownerId)!.name,
              nameBn: lenderOf.get(r.ownerId)!.nameBn,
            }
          : {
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
        product: r.productCode
          ? {
              code: r.productCode,
              name: product?.name ?? r.productCode,
              nameBn: product?.nameBn ?? r.productCode,
            }
          : null,
        quantity: r.quantity,
        unitKg: r.unitKg,
        originalQuantity: r.originalQuantity,
        status: r.status,
        purpose: r.purpose,
        parentId: r.parentId,
        intake: {
          readings: r.readings,
          placements: r.placements,
          qualityCheck: qcRef(r.qualityCheckId, qcOf, names),
          bagCount: r.bagCount,
          moisturePercent: r.moisturePercent,
          intakeDate: r.intakeDate,
          notes: r.notes,
        },
        heldIn: heldIn.get(r.id) ?? [],
        heldForOrders: heldOf.get(r.id) ?? 0,
        awaitingPayment: soldOf.get(r.id) ?? 0,
        releasing: releaseOf.get(r.id)?.quantity ?? 0,
        openReleaseId: releaseOf.get(r.id)?.id ?? null,
        expiresOn: r.expiresOn,
        recheckPending: waiting.has(r.id),
        expired: isPastDay(r.expiresOn, now),
        issuedAt: r.issuedAt,
        collectedAt: r.collectedAt,
        expected: expectedOf(r),
        detailsHash: r.detailsHash,
        verifyUrl: this.verifyUrl(r.id),
      };
    });
  }
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

/** A For Sale receipt's Expected Payable, with the commission off too. */
function expectedOf(r: WarehouseReceipt): ExpectedPayableDto | null {
  if (
    r.purpose !== ReceiptPurpose.FOR_SALE ||
    r.expectedPayable === null ||
    !r.expectedBasis ||
    !r.expectedAt
  ) {
    return null;
  }
  const bps = r.expectedCommissionBps ?? 0;
  const commission = shareOf(r.expectedPayable, bps);
  return {
    payable: poishaToTaka(r.expectedPayable),
    basis: r.expectedBasis,
    commissionBps: bps,
    commission: poishaToTaka(commission),
    afterCommission: poishaToTaka(r.expectedPayable - commission),
    at: r.expectedAt,
  };
}

/** A receipt's QC, as its intake shows it. */
function qcRef(
  id: string | null,
  qcOf: Map<string, Pick<QualityCheck, 'id' | 'inspectorId' | 'checkedOn'>>,
  names: Map<string, string>,
): QcRefDto | null {
  const qc = id ? qcOf.get(id) : undefined;
  return qc
    ? {
        id: qc.id,
        checkedOn: qc.checkedOn,
        inspector: {
          id: qc.inspectorId,
          name: names.get(qc.inspectorId) ?? '',
        },
      }
    : null;
}

/** A list for `IN (...)`: never empty, matching nothing when it would be. */
const orNone = (ids: string[]): string[] => (ids.length ? ids : [ZERO_UUID]);

function districtName(code: string): string {
  return isDistrictCode(code) ? BD_DISTRICTS[code].name : code;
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
    | 'productCode'
    | 'readings'
    | 'placements'
    | 'originalQuantity'
    | 'unitKg'
    | 'qualityCheckId'
    | 'bagCount'
    | 'moisturePercent'
    | 'intakeDate'
    | 'notes'
  >,
  /** Who deposited it, when that is no longer its holder (a lender that took it on default). */
  depositorId: string = r.ownerId,
): string {
  return fingerprint('warehouse.intake', {
    v: 6,
    receiptId: r.id,
    qualityCheckId: r.qualityCheckId,
    sellerId: depositorId,
    siteId: r.siteId,
    produceCode: r.produceCode,
    productCode: r.productCode,
    readings: r.readings,
    placements: r.placements,
    quantity: r.originalQuantity,
    unitKg: r.unitKg,
    bagCount: r.bagCount,
    moisturePercent: r.moisturePercent,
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
    | 'readings'
    | 'bagCount'
    | 'moisturePercent'
    | 'notes'
  >,
): string {
  return fingerprint('warehouse.recheck', {
    v: 3,
    receiptId: c.receiptId,
    checkedOn: c.checkedOn,
    newExpiresOn: c.newExpiresOn,
    readings: c.readings,
    bagCount: c.bagCount,
    moisturePercent: c.moisturePercent,
    notes: c.notes,
  });
}

/**
 * Finds `count` free units at a site: free units of lots already
 * partly used first, then empty lots, each by number. Placements at a site
 * are made one at a time (its row is locked), so two intakes never take
 * the same unit. Refused when the site has too few free units.
 */
export async function placeInUnits(
  m: EntityManager,
  siteId: string,
  count: number,
): Promise<LotPlacement[]> {
  const [site] = await m.query<Array<{ lot_count: number }>>(
    'SELECT "lot_count" FROM "warehouse_sites" WHERE "id" = $1 FOR UPDATE',
    [siteId],
  );
  const taken = await m.query<Array<{ lot: number; unit: number }>>(
    'SELECT "lot", "unit" FROM "lot_units" WHERE "site_id" = $1',
    [siteId],
  );
  const used = new Map<number, Set<number>>();
  for (const t of taken) {
    if (!used.has(t.lot)) used.set(t.lot, new Set());
    used.get(t.lot)!.add(t.unit);
  }
  const lots = Array.from({ length: site.lot_count }, (_, i) => i + 1);
  const partly = lots.filter(
    (l) => used.has(l) && used.get(l)!.size < UNITS_PER_LOT,
  );
  const empty = lots.filter((l) => !used.has(l));
  const free =
    site.lot_count * UNITS_PER_LOT -
    [...used.values()].reduce((n, u) => n + u.size, 0);
  if (free < count) {
    throw new UnprocessableEntityException({
      message: `The site has only ${free} units free; this takes ${count}`,
      code: ErrorCode.WAREHOUSE_FULL,
      details: { freeUnits: free, units: count },
    });
  }
  const placed: LotPlacement[] = [];
  let left = count;
  for (const lot of [...partly, ...empty]) {
    const units: number[] = [];
    for (let unit = 1; unit <= UNITS_PER_LOT && left > 0; unit++) {
      if (used.get(lot)?.has(unit)) continue;
      units.push(unit);
      left -= 1;
    }
    placed.push({ lot, units });
    if (left === 0) break;
  }
  return placed;
}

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
