import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { ContractTransaction } from 'ethers';
import { Brackets, In, Repository, type SelectQueryBuilder } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import type { WarehouseReceipt as ReceiptContract } from '../../blockchain/generated';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { fingerprint } from '../../blockchain/utils/fingerprint';
import { codeToBytes32, uuidToBytes32 } from '../../blockchain/utils/ids';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import { type Problem, problem } from '../../common/errors/problem';
import { bdDate, bdDayEnd, isPastDay } from '../../common/time/bd-dates';
import type { AuthUser } from '../auth/auth-user';
import { CatalogService } from '../catalog/catalog.service';
import { Product } from '../products/entities/product.entity';
import { User } from '../users/entities/user.entity';
import { PeopleNames } from '../users/people-names';
import { PersonSearch } from '../users/person-search';
import { Role } from '../users/roles';
import type {
  IssueQualityCheckDto,
  ListQualityChecksQueryDto,
  QualityCheckDto,
} from './dto/quality-check.dto';
import { QcStatus, QualityCheck } from './entities/quality-check.entity';
import { WarehouseInspector } from './entities/warehouse-inspector.entity';
import { WarehouseOperator } from './entities/warehouse-operator.entity';
import { WarehouseSite } from './entities/warehouse-site.entity';
import {
  checkReadings,
  intakeValues,
  invalid,
  isDepositor,
} from './intake-checks';
import { receiptNumberRange } from './warehouse.service';

/** A QC can be taken in on the day of the check and the six after it. */
export const QC_VALID_DAYS = 7;

const STAFF: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);

const QC_ID = /^0x[0-9a-f]{64}$/;

/**
 * Quality certificates (QCs): the first step of a deposit. An inspector of a
 * site checks crop a verified seller brought, weighs it and records a
 * reading for each quality limit of the standard product it meets; the QC
 * goes on the ledger. The seller presents it to an operator of the same
 * site, who takes the crop in against it (WarehouseService.issue).
 */
@Injectable()
export class QualityChecksService {
  constructor(
    @InjectRepository(QualityCheck)
    private readonly qcs: Repository<QualityCheck>,
    @InjectRepository(WarehouseSite)
    private readonly sites: Repository<WarehouseSite>,
    @InjectRepository(WarehouseInspector)
    private readonly inspectors: Repository<WarehouseInspector>,
    @InjectRepository(WarehouseOperator)
    private readonly operators: Repository<WarehouseOperator>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    private readonly catalog: CatalogService,
    private readonly people: PeopleNames,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
    private readonly clock: ChainClock,
    private readonly search: PersonSearch,
  ) {}

  /**
   * An inspector of the site checks the crop and issues its QC: a standard
   * product of that site, the kg one unit holds and the weight in whole units of it, and a reading
   * within each of the product's limits (crop that fails gets no QC). It can
   * be taken in until the sixth day after the check.
   */
  async issue(
    actor: AuthUser,
    dto: IssueQualityCheckDto,
  ): Promise<QualityCheckDto> {
    await this.inspectsAt(actor, dto.siteId);
    const site = await this.sites.findOneBy({ id: dto.siteId });
    if (site?.closed) {
      throw new ConflictException({
        message: 'This site is closed: it takes no new goods or operators',
        code: ErrorCode.SITE_CLOSED,
      });
    }
    const seller = await this.users.findOneBy({ id: dto.sellerId });
    if (!isDepositor(seller)) {
      throw new UnprocessableEntityException({
        message: 'A QC is issued only to a verified seller',
        code: ErrorCode.SELLER_NOT_FOUND,
      });
    }
    const product = await this.products.findOneBy({ code: dto.productCode });
    if (!product) {
      throw new NotFoundException({
        message: 'Product not found',
        code: ErrorCode.PRODUCT_NOT_FOUND,
      });
    }
    if (product.siteId !== dto.siteId) {
      throw new UnprocessableEntityException({
        message: `Product ${product.code} is not kept at this site`,
        code: ErrorCode.PRODUCT_NOT_AT_SITE,
        details: { product: product.code },
      });
    }

    const today = bdDate(await this.clock.now());
    const validUntil = addDays(dto.checkedOn, QC_VALID_DAYS - 1);
    const problems: Problem[] = [];
    if (dto.produceCode && dto.produceCode !== product.produceCode) {
      problems.push(
        problem(
          ErrorCode.PRODUCT_CROP_MISMATCH,
          `Product ${product.code} is not of crop ${dto.produceCode}`,
          { product: product.code, produce: dto.produceCode },
        ),
      );
    }
    if (dto.checkedOn > today) {
      problems.push(
        problem(ErrorCode.CHECK_IN_FUTURE, 'checkedOn cannot be in the future'),
      );
    } else if (validUntil < today) {
      problems.push(
        problem(
          ErrorCode.CHECK_TOO_OLD,
          `A QC is valid for ${QC_VALID_DAYS} days from its check`,
          { days: QC_VALID_DAYS },
        ),
      );
    }
    // Whole units only: no unit is ever part full.
    if (dto.quantity % dto.unitKg !== 0) {
      problems.push(
        problem(
          ErrorCode.QUANTITY_NOT_WHOLE_UNITS,
          `The quantity must be a multiple of ${dto.unitKg} kg (one unit)`,
          { unit: dto.unitKg },
        ),
      );
    }
    const readings = checkReadings(product, dto.readings, problems);
    const values = intakeValues(dto, problems);
    if (problems.length > 0) throw invalid(problems);

    const row = this.qcs.create({
      id: `0x${randomBytes(32).toString('hex')}`,
      siteId: dto.siteId,
      sellerId: seller.id,
      productCode: product.code,
      produceCode: product.produceCode,
      quantity: dto.quantity,
      unitKg: dto.unitKg,
      readings,
      bagCount: values.bagCount,
      moisturePercent: values.moisturePercent,
      notes: values.notes,
      checkedOn: dto.checkedOn,
      validUntil,
      inspectorId: actor.id,
      status: QcStatus.SUBMITTED,
      receiptId: null,
    });
    row.detailsHash = qcFingerprint(row);
    await this.qcs.insert(row);
    try {
      await this.send(actor, (c) =>
        c.issueQualityCheck.populateTransaction(
          row.id,
          uuidToBytes32(row.siteId),
          uuidToBytes32(row.sellerId),
          codeToBytes32(row.productCode),
          row.quantity,
          row.unitKg,
          // Through the whole of its last day.
          bdDayEnd(validUntil) - 1,
          row.detailsHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException)
        await this.qcs.delete({ id: row.id });
      throw error;
    }
    return this.findOne(actor, row.id);
  }

  /**
   * An inspector of the site takes back a QC not yet taken in (a wrong
   * weight, the wrong seller), saying why. The ledger keeps the reason's
   * fingerprint.
   */
  async withdraw(
    actor: AuthUser,
    id: string,
    reason: string,
  ): Promise<QualityCheckDto> {
    const qc = await this.load(id);
    await this.inspectsAt(actor, qc.siteId);
    if (qc.status !== QcStatus.ISSUED) {
      throw new ConflictException({
        message: 'This QC was already used or withdrawn',
        code: ErrorCode.QC_NOT_OPEN,
        details: { status: qc.status },
      });
    }
    await this.send(actor, (c) =>
      c.withdrawQualityCheck.populateTransaction(
        qc.id,
        qcWithdrawalFingerprint(qc.id, reason),
      ),
    );
    await this.qcs.update({ id: qc.id }, { withdrawalReason: reason });
    return this.findOne(actor, qc.id);
  }

  async list(
    actor: AuthUser,
    q: ListQualityChecksQueryDto,
  ): Promise<Paginated<QualityCheckDto>> {
    const qb = this.qcs
      .createQueryBuilder('c')
      .where("c.status <> 'submitted'");
    await this.scope(actor, qb);
    if (q.siteId) qb.andWhere('c.site_id = :sid', { sid: q.siteId });
    if (q.sellerId)
      qb.andWhere('c.seller_id = :seller', { seller: q.sellerId });
    if (q.status) qb.andWhere('c.status = :st', { st: q.status });
    const text = (q.q ?? '').trim();
    if (text) {
      const number = receiptNumberRange(text.replace(/^qc-?/i, ''));
      const seller = this.search.condition('c.seller_id', text, 'Seller');
      qb.andWhere(
        new Brackets((b) => {
          b.where('1 = 0');
          if (number) b.orWhere('(c.id >= :idFrom AND c.id < :idTo)', number);
          if (seller) b.orWhere(seller.sql, seller.params);
        }),
      );
    }
    const [rows, total] = await qb
      .orderBy('c.created_at', 'DESC')
      .addOrderBy('c.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(rows), total, q);
  }

  async findOne(actor: AuthUser, id: string): Promise<QualityCheckDto> {
    const qb = this.qcs
      .createQueryBuilder('c')
      .where('c.id = :id', { id })
      .andWhere("c.status <> 'submitted'");
    await this.scope(actor, qb);
    const row = await qb.getOne();
    if (!row) throw notFound();
    const [dto] = await this.dtos([row]);
    return dto;
  }

  // --- Helpers ---

  private async load(id: string): Promise<QualityCheck> {
    const qc = QC_ID.test(id) ? await this.qcs.findOneBy({ id }) : null;
    if (!qc || qc.status === QcStatus.SUBMITTED) throw notFound();
    return qc;
  }

  /** The actor must inspect at the site. */
  private async inspectsAt(actor: AuthUser, siteId: string): Promise<void> {
    const covers = await this.inspectors.existsBy({
      inspectorId: actor.id,
      siteId,
      assigned: true,
    });
    if (!covers) {
      throw new ForbiddenException({
        message: 'You do not inspect at this site',
        code: ErrorCode.NOT_SITE_INSPECTOR,
      });
    }
  }

  /**
   * Office staff see every QC; inspectors those of the sites they cover;
   * operators their site's; a seller their own.
   */
  private async scope(
    actor: AuthUser,
    qb: SelectQueryBuilder<QualityCheck>,
  ): Promise<void> {
    if (STAFF.has(actor.role)) return;
    let sites: string[] | null = null;
    if (actor.role === Role.INSPECTOR) {
      const rows = await this.inspectors.find({
        where: { inspectorId: actor.id, assigned: true },
        select: { siteId: true },
      });
      sites = rows.map((r) => r.siteId);
    } else if (actor.role === Role.WAREHOUSE) {
      const row = await this.operators.findOne({
        where: { operatorId: actor.id },
        select: { operatorId: true, siteId: true },
      });
      sites = row?.siteId ? [row.siteId] : [];
    }
    if (sites) {
      qb.andWhere('c.site_id IN (:...sites)', {
        sites: sites.length ? sites : [ZERO_UUID],
      });
      return;
    }
    qb.andWhere('c.seller_id = :me', { me: actor.id });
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

  /** One query each for sites, products and names, whatever the page size. */
  private async dtos(rows: QualityCheck[]): Promise<QualityCheckDto[]> {
    if (rows.length === 0) return [];
    const [sites, products, names, now] = await Promise.all([
      this.sites.find({
        where: { id: In([...new Set(rows.map((r) => r.siteId))]) },
        select: { id: true, name: true },
      }),
      this.products.find({
        where: { code: In([...new Set(rows.map((r) => r.productCode))]) },
        select: { code: true, name: true, nameBn: true },
      }),
      this.people.names(rows.flatMap((r) => [r.sellerId, r.inspectorId])),
      this.clock.now(),
    ]);
    const siteName = new Map(sites.map((s) => [s.id, s.name]));
    const productOf = new Map(products.map((p) => [p.code, p]));
    return rows.map((r) => {
      const product = productOf.get(r.productCode);
      const produce = this.catalog.produceTypes.get(r.produceCode);
      const unit = produce
        ? this.catalog.units.get(produce.unitCode)
        : undefined;
      return {
        id: r.id,
        site: { id: r.siteId, name: siteName.get(r.siteId) ?? '' },
        seller: { id: r.sellerId, name: names.get(r.sellerId) ?? '' },
        produce: {
          code: r.produceCode,
          name: produce?.name ?? r.produceCode,
          unit: unit?.symbol ?? '',
          unitBn: unit?.symbolBn ?? '',
        },
        product: {
          code: r.productCode,
          name: product?.name ?? r.productCode,
          nameBn: product?.nameBn ?? r.productCode,
        },
        quantity: r.quantity,
        unitKg: r.unitKg,
        units: r.quantity / r.unitKg,
        readings: r.readings,
        bagCount: r.bagCount,
        moisturePercent: r.moisturePercent,
        notes: r.notes,
        checkedOn: r.checkedOn,
        validUntil: r.validUntil,
        expired: r.status === QcStatus.ISSUED && isPastDay(r.validUntil, now),
        inspector: { id: r.inspectorId, name: names.get(r.inspectorId) ?? '' },
        status: r.status,
        receiptId: r.receiptId,
        issuedAt: r.issuedAt,
        usedAt: r.usedAt,
        withdrawnAt: r.withdrawnAt,
        withdrawalReason: r.withdrawalReason,
        detailsHash: r.detailsHash,
      };
    });
  }
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

function notFound(): NotFoundException {
  return new NotFoundException({
    message: 'QC not found',
    code: ErrorCode.QC_NOT_FOUND,
  });
}

/** `iso` plus `days` calendar days. */
function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The QC's detailsHash: the check, bound to QC, seller, site and inspector. */
export function qcFingerprint(
  c: Pick<
    QualityCheck,
    | 'id'
    | 'siteId'
    | 'sellerId'
    | 'productCode'
    | 'produceCode'
    | 'quantity'
    | 'unitKg'
    | 'readings'
    | 'bagCount'
    | 'moisturePercent'
    | 'notes'
    | 'checkedOn'
    | 'validUntil'
    | 'inspectorId'
  >,
): string {
  return fingerprint('warehouse.quality-check', {
    v: 1,
    qcId: c.id,
    siteId: c.siteId,
    sellerId: c.sellerId,
    productCode: c.productCode,
    produceCode: c.produceCode,
    quantity: c.quantity,
    unitKg: c.unitKg,
    readings: c.readings,
    bagCount: c.bagCount,
    moisturePercent: c.moisturePercent,
    notes: c.notes,
    checkedOn: c.checkedOn,
    validUntil: c.validUntil,
    inspectorId: c.inspectorId,
  });
}

/** What the ledger keeps of an inspector's reason for withdrawing a QC. */
export function qcWithdrawalFingerprint(qcId: string, reason: string): string {
  return fingerprint('warehouse.qc-withdrawal', { v: 1, qcId, reason });
}
