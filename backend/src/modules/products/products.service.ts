import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { ContractTransaction } from 'ethers';
import { Brackets, In, QueryFailedError, Repository } from 'typeorm';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import type { ProductRegistry } from '../../blockchain/generated';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { fingerprint } from '../../blockchain/utils/fingerprint';
import { codeToBytes32, uuidToBytes32 } from '../../blockchain/utils/ids';
import { poishaToTaka, takaToPoisha } from '../../blockchain/utils/money';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import { type Problem, problem } from '../../common/errors/problem';
import {
  matchesWord,
  searchWords,
  wordPattern,
} from '../../common/search/words';
import { normaliseDecimal } from '../../common/text/measurements';
import type { AuthUser } from '../auth/auth-user';
import { ProduceCategory } from '../catalog/catalog.enums';
import { CatalogService } from '../catalog/catalog.service';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import type {
  CreateProductDto,
  ListProductsQueryDto,
  ProductDto,
  ProductVersionDto,
  QualityLimitDto,
  UpdateProductDto,
} from './dto/product.dto';
import { Product } from './entities/product.entity';
import { ProductVersion } from './entities/product-version.entity';
import {
  MEASURES,
  type QualityLimit,
  QualityMeasure,
  ProductStatus,
} from './product.enums';
import { LOT_KG } from '../warehouse/entities/lot-unit.entity';

/** The terms the ledger enforces, as a product row holds them. */
type TermsFields = Pick<
  Product,
  'lotSize' | 'priceUnitCode' | 'priceUnitSize' | 'tickPoisha' | 'priceLimitBps'
>;

const MEASURE_ORDER = Object.values(QualityMeasure);

/**
 * Standard products: a crop of one quality at one warehouse site, and the
 * terms it trades under. Each is kept here and registered on the ledger
 * (ProductRegistry); every change of terms, or a pause or resume, is a new
 * version there. If the ledger refuses, the database is put back as it was.
 */
@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(ProductVersion)
    private readonly versions: Repository<ProductVersion>,
    @InjectRepository(WarehouseSite)
    private readonly sites: Repository<WarehouseSite>,
    private readonly catalog: CatalogService,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
  ) {}

  /** Products by sort order and name, filtered and searched. */
  async list(q: ListProductsQueryDto): Promise<Paginated<ProductDto>> {
    const qb = this.products
      .createQueryBuilder('p')
      .leftJoin(WarehouseSite, 's', 's.id = p.site_id');
    if (q.produceCode)
      qb.andWhere('p.produce_code = :pc', { pc: q.produceCode });
    if (q.siteId) qb.andWhere('p.site_id = :site', { site: q.siteId });
    if (q.status) qb.andWhere('p.status = :st', { st: q.status });
    searchWords(q.q).forEach((w, i) => {
      // A crop is found by its name in either language.
      const crops = this.catalog.produceTypes
        .list(true)
        .filter((c) => matchesWord(c.name, w) || matchesWord(c.nameBn, w))
        .map((c) => c.code);
      qb.andWhere(
        new Brackets((b) => {
          for (const col of [
            'p.name',
            'p.name_bn',
            'p.variety',
            'p.variety_bn',
            'p.code',
            's.name',
          ]) {
            b.orWhere(`${col} ~* :w${i}`, { [`w${i}`]: wordPattern(w) });
          }
          if (crops.length > 0) {
            b.orWhere(`p.produce_code IN (:...c${i})`, { [`c${i}`]: crops });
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
    return new Paginated(await this.dtos(rows), total, q);
  }

  async one(code: string): Promise<ProductDto> {
    return (await this.dtos([await this.load(code)]))[0];
  }

  /** The ledger's versions of the terms, newest first. */
  async history(code: string): Promise<ProductVersionDto[]> {
    await this.load(code);
    const rows = await this.versions.find({
      where: { productCode: code },
      order: { version: 'DESC' },
    });
    return rows.map((v) => ({
      version: v.version,
      lotSize: v.lotSize,
      priceUnitSize: v.priceUnitSize,
      tick: poishaToTaka(BigInt(v.tickPoisha)),
      priceLimitPercent: percent(v.priceLimitBps),
      active: v.active,
      setAt: v.setAt,
    }));
  }

  async create(actor: AuthUser, dto: CreateProductDto): Promise<ProductDto> {
    if (await this.products.existsBy({ code: dto.code })) {
      throw new ConflictException({
        message: `The product code ${dto.code} already exists`,
        code: ErrorCode.CATALOG_CODE_EXISTS,
        details: { code: dto.code },
      });
    }
    const crop = this.catalog.produceTypes.requireActive(dto.produceCode);
    if (crop.category === ProduceCategory.PERISHABLE) {
      throw new UnprocessableEntityException({
        message: 'Fresh produce is sold directly, not stored',
        code: ErrorCode.NOT_STORABLE,
      });
    }
    // Warehouses store crop in units of 100 kg.
    if (crop.unitCode !== 'KG') {
      throw new UnprocessableEntityException({
        message: 'Standard products are only for crops counted in kg',
        code: ErrorCode.CROP_NOT_IN_KG,
        details: { unit: crop.unitCode },
      });
    }
    const site = await this.sites.findOneBy({ id: dto.siteId });
    if (!site || site.status !== 'registered') {
      throw new NotFoundException({
        message: 'Site not found',
        code: ErrorCode.SITE_NOT_FOUND,
      });
    }
    if (site.closed) {
      throw new ConflictException({
        message: 'This site is closed: it takes no new goods or operators',
        code: ErrorCode.SITE_CLOSED,
      });
    }
    const problems: Problem[] = [];
    const qualityLimits = this.limits(dto.qualityLimits, problems);
    const terms = this.terms(
      {
        lotSize: dto.lotSize ?? LOT_KG,
        priceUnitCode: dto.priceUnitCode,
        priceUnitSize: dto.priceUnitSize,
        tick: dto.tick,
        priceLimitPercent: dto.priceLimitPercent,
      },
      crop.unitCode,
      problems,
    );
    if (problems.length > 0) throw invalid(problems);

    const row = this.products.create({
      code: dto.code,
      name: dto.name,
      nameBn: dto.nameBn,
      produceCode: dto.produceCode,
      variety: dto.variety?.trim() || null,
      varietyBn: dto.varietyBn?.trim() || null,
      qualityLimits,
      ...(terms as TermsFields),
      siteId: dto.siteId,
      status: ProductStatus.ACTIVE,
      sortOrder: dto.sortOrder ?? 0,
      chainState: 'submitted',
      version: 0,
    });
    row.detailsHash = productFingerprint(row);
    try {
      await this.products.insert(row);
    } catch (error) {
      throw nameTaken(error) ?? error;
    }
    try {
      await this.send(actor, (c) =>
        c.registerProduct.populateTransaction(
          codeToBytes32(row.code),
          codeToBytes32(row.produceCode),
          uuidToBytes32(row.siteId),
          ledgerTerms(row),
          row.detailsHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.products.delete({ code: row.code });
      }
      throw error;
    }
    return this.one(row.code);
  }

  /**
   * New names or terms: a new version on the ledger when anything it holds
   * changes. The sort order alone stays here.
   */
  async update(
    actor: AuthUser,
    code: string,
    dto: UpdateProductDto,
  ): Promise<ProductDto> {
    const current = await this.load(code);
    const crop = this.catalog.produceTypes.find(current.produceCode);
    const problems: Problem[] = [];
    const terms = this.terms(
      {
        lotSize: dto.lotSize ?? current.lotSize,
        priceUnitCode: dto.priceUnitCode ?? current.priceUnitCode,
        priceUnitSize: dto.priceUnitSize ?? current.priceUnitSize,
        tick: dto.tick ?? poishaToTaka(BigInt(current.tickPoisha)),
        priceLimitPercent:
          dto.priceLimitPercent ?? percent(current.priceLimitBps),
      },
      crop.unitCode,
      problems,
      dto.priceUnitCode !== undefined,
    );
    if (problems.length > 0) throw invalid(problems);
    const next: Product = Object.assign(this.products.create(), current, {
      name: dto.name ?? current.name,
      nameBn: dto.nameBn ?? current.nameBn,
      sortOrder: dto.sortOrder ?? current.sortOrder,
      ...(terms as TermsFields),
    });
    next.detailsHash = productFingerprint(next);
    const ledger = next.detailsHash !== current.detailsHash;
    try {
      await this.products.update({ code }, editable(next));
    } catch (error) {
      throw nameTaken(error) ?? error;
    }
    if (ledger) await this.toLedger(actor, next, current);
    return this.one(code);
  }

  /** Pauses trading in a product, or resumes it: a new version either way. */
  async setStatus(
    actor: AuthUser,
    code: string,
    status: ProductStatus,
  ): Promise<ProductDto> {
    const current = await this.load(code);
    if (current.status !== status) {
      const next = Object.assign(this.products.create(), current, { status });
      await this.products.update({ code }, { status });
      await this.toLedger(actor, next, current);
    }
    return this.one(code);
  }

  // --- Helpers ---

  private async load(code: string): Promise<Product> {
    const row = await this.products.findOneBy({ code });
    if (!row) {
      throw new NotFoundException({
        message: 'Product not found',
        code: ErrorCode.PRODUCT_NOT_FOUND,
        details: { code },
      });
    }
    return row;
  }

  /** The next version on the ledger; a refusal puts the row back. */
  private async toLedger(
    actor: AuthUser,
    next: Product,
    previous: Product,
  ): Promise<void> {
    try {
      await this.send(actor, (c) =>
        c.setTerms.populateTransaction(
          codeToBytes32(next.code),
          ledgerTerms(next),
          next.detailsHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.products.update(
          { code: previous.code },
          { ...editable(previous), status: previous.status },
        );
      }
      throw error;
    }
  }

  private async send(
    actor: AuthUser,
    build: (c: ProductRegistry) => Promise<ContractTransaction>,
  ) {
    const result = await this.tx.send(actor.keyIndex, 'ProductRegistry', build);
    await this.applier.apply(result);
    return result;
  }

  /** Each measure once, its most in canonical form, in a fixed order. */
  private limits(
    input: QualityLimitDto[],
    problems: Problem[],
  ): QualityLimit[] {
    const seen = new Set<QualityMeasure>();
    const out: QualityLimit[] = [];
    for (const l of input) {
      if (seen.has(l.measure)) {
        problems.push(
          problem(
            ErrorCode.QUALITY_LIMIT_REPEATED,
            `${MEASURES[l.measure].label} is limited more than once`,
            { measure: l.measure },
          ),
        );
        continue;
      }
      seen.add(l.measure);
      const def = MEASURES[l.measure];
      const max = normaliseDecimal(l.max, def.decimals, 0, def.max, {
        key: `qualityLimits.${l.measure}`,
        label: def.label,
        labelBn: def.labelBn,
      });
      if (typeof max === 'string') out.push({ measure: l.measure, max });
      else problems.push(max.problem);
    }
    return out.sort(
      (a, b) =>
        MEASURE_ORDER.indexOf(a.measure) - MEASURE_ORDER.indexOf(b.measure),
    );
  }

  /** The terms as stored, or problems: price unit, tick, limit, whole units per lot. */
  private terms(
    dto: {
      lotSize: number;
      priceUnitCode: string;
      priceUnitSize: number;
      tick: string;
      priceLimitPercent: string;
    },
    cropUnit: string,
    problems: Problem[],
    checkUnit = true,
  ): TermsFields | null {
    if (checkUnit) {
      const unit = this.catalog.units.requireActive(dto.priceUnitCode);
      const crop = this.catalog.units.find(cropUnit);
      if (unit.kind !== crop.kind) {
        problems.push(
          problem(
            ErrorCode.PRICE_UNIT_KIND_MISMATCH,
            `Prices must be per a unit of ${crop.kind}, like the crop`,
            { unit: dto.priceUnitCode, crop: cropUnit },
          ),
        );
      }
    }
    const tick = normaliseDecimal(dto.tick, 2, 0.01, 1_000_000_000_000, {
      key: 'tick',
      label: 'Tick',
      labelBn: 'দামের ধাপ',
    });
    if (typeof tick !== 'string') problems.push(tick.problem);
    const limit = normaliseDecimal(dto.priceLimitPercent, 2, 0.01, 100, {
      key: 'priceLimitPercent',
      label: 'Daily price limit',
      labelBn: 'দৈনিক মূল্যসীমা',
    });
    if (typeof limit !== 'string') problems.push(limit.problem);
    if (dto.lotSize !== LOT_KG) {
      problems.push(
        problem(ErrorCode.LOT_SIZE_FIXED, `Every lot is ${LOT_KG} kg`, {
          lotSize: LOT_KG,
        }),
      );
    } else if (dto.lotSize % dto.priceUnitSize !== 0) {
      problems.push(
        problem(
          ErrorCode.LOT_NOT_WHOLE_PRICE_UNITS,
          'A lot must be a whole number of price units',
          { lotSize: dto.lotSize, priceUnitSize: dto.priceUnitSize },
        ),
      );
    }
    if (typeof tick !== 'string' || typeof limit !== 'string') return null;
    return {
      lotSize: dto.lotSize,
      priceUnitCode: dto.priceUnitCode,
      priceUnitSize: dto.priceUnitSize,
      tickPoisha: Number(takaToPoisha(tick)),
      priceLimitBps: Number(takaToPoisha(limit)),
    };
  }

  private async dtos(rows: Product[]): Promise<ProductDto[]> {
    if (rows.length === 0) return [];
    const sites = await this.sites.find({
      where: { id: In([...new Set(rows.map((p) => p.siteId))]) },
      select: { id: true, name: true, districtCode: true },
    });
    const byId = new Map(sites.map((s) => [s.id, s]));
    return rows.map((p) => {
      const s = byId.get(p.siteId);
      return {
        code: p.code,
        name: p.name,
        nameBn: p.nameBn,
        produceCode: p.produceCode,
        variety: p.variety,
        varietyBn: p.varietyBn,
        qualityLimits: p.qualityLimits,
        lotSize: p.lotSize,
        priceUnitCode: p.priceUnitCode,
        priceUnitSize: p.priceUnitSize,
        tick: poishaToTaka(BigInt(p.tickPoisha)),
        priceLimitPercent: percent(p.priceLimitBps),
        site: {
          id: p.siteId,
          name: s?.name ?? '',
          districtCode: s?.districtCode ?? '',
        },
        status: p.status,
        sortOrder: p.sortOrder,
        chainState: p.chainState,
        version: p.version,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      };
    });
  }
}

/** The fields an edit may write. */
function editable(p: Product): Partial<Product> {
  return {
    name: p.name,
    nameBn: p.nameBn,
    sortOrder: p.sortOrder,
    lotSize: p.lotSize,
    priceUnitCode: p.priceUnitCode,
    priceUnitSize: p.priceUnitSize,
    tickPoisha: p.tickPoisha,
    priceLimitBps: p.priceLimitBps,
    detailsHash: p.detailsHash,
  };
}

/** The terms in ProductRegistry's shape. */
function ledgerTerms(p: Product) {
  return {
    lotSize: BigInt(p.lotSize),
    priceUnitSize: BigInt(p.priceUnitSize),
    tick: BigInt(p.tickPoisha),
    priceLimitBps: p.priceLimitBps,
    active: p.status === ProductStatus.ACTIVE,
  };
}

/** Basis points as a percentage with two places: 1000 -> "10.00". */
function percent(bps: number): string {
  return poishaToTaka(BigInt(bps));
}

/**
 * A product's detailsHash: everything the catalog says of it but its sort
 * order and whether it trades (which the ledger holds in its terms).
 */
export function productFingerprint(
  p: Pick<
    Product,
    | 'code'
    | 'name'
    | 'nameBn'
    | 'produceCode'
    | 'variety'
    | 'varietyBn'
    | 'qualityLimits'
    | 'siteId'
  > &
    TermsFields,
): string {
  return fingerprint('catalog.product', {
    v: 1,
    code: p.code,
    name: p.name,
    nameBn: p.nameBn,
    produceCode: p.produceCode,
    variety: p.variety,
    varietyBn: p.varietyBn,
    qualityLimits: p.qualityLimits,
    siteId: p.siteId,
    lotSize: p.lotSize,
    priceUnitCode: p.priceUnitCode,
    priceUnitSize: p.priceUnitSize,
    tickPoisha: p.tickPoisha,
    priceLimitBps: p.priceLimitBps,
  });
}

function invalid(problems: Problem[]) {
  return new UnprocessableEntityException({
    message: 'Some details are not valid',
    code: ErrorCode.INVALID_DETAILS,
    details: { problems },
  });
}

/** A second product of the same name (any case), or of the same code. */
function nameTaken(error: unknown): ConflictException | null {
  if (!(error instanceof QueryFailedError)) return null;
  const driver = error.driverError as { code?: string; constraint?: string };
  if (driver.code !== '23505') return null;
  return new ConflictException(
    driver.constraint === 'uq_products_name'
      ? {
          message: 'A product with this name already exists',
          code: ErrorCode.CATALOG_NAME_EXISTS,
        }
      : {
          message: 'A product with this code already exists',
          code: ErrorCode.CATALOG_CODE_EXISTS,
        },
  );
}
