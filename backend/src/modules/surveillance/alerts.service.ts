import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import type { AuthUser } from '../auth/auth-user';
import { Product } from '../products/entities/product.entity';
import { PeopleNames } from '../users/people-names';
import { PersonSearch } from '../users/person-search';
import type {
  AlertDetailDto,
  AlertDto,
  CloseAlertDto,
  ListAlertsQueryDto,
} from './dto/surveillance.dto';
import { SurveillanceAlert } from './entities/surveillance-alert.entity';
import { SurveillanceHit } from './entities/surveillance-hit.entity';
import { AlertStatus } from './surveillance.enums';

/** The largest trade number the table holds (int). */
const MAX_TRADE = 2_147_483_647;

/** Trades listed on an alert's page. */
export const TRADES_SHOWN = 100;

const notFound = () =>
  new NotFoundException({
    message: 'Alert not found',
    code: ErrorCode.ALERT_NOT_FOUND,
  });

/** The alerts auditors review: listed, read, and closed with a note. */
@Injectable()
export class AlertsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(SurveillanceAlert)
    private readonly alerts: Repository<SurveillanceAlert>,
    @InjectRepository(SurveillanceHit)
    private readonly hits: Repository<SurveillanceHit>,
    @InjectRepository(Product)
    private readonly products: Repository<Product>,
    private readonly people: PeopleNames,
    private readonly search: PersonSearch,
  ) {}

  /** Open ones by the latest sighting; closed ones too, newest first. */
  async list(q: ListAlertsQueryDto): Promise<Paginated<AlertDto>> {
    const qb = this.alerts
      .createQueryBuilder('a')
      .leftJoin('products', 'p', 'p.code = a.product_code')
      .orderBy('a.last_seen_at', 'DESC')
      .addOrderBy('a.id', 'ASC')
      .skip(q.skip)
      .take(q.limit);
    if (q.status) qb.andWhere('a.status = :status', { status: q.status });
    if (q.rule) qb.andWhere('a.rule = :rule', { rule: q.rule });
    const text = q.q?.trim();
    if (text) {
      const parts = [
        'a.product_code = :code',
        '(p.name ILIKE :name OR p.name_bn ILIKE :name)',
        // A pair's alert is about the products its trades were in.
        `EXISTS (SELECT 1 FROM surveillance_hits h1 JOIN products p1 ON p1.code = h1.product_code
                  WHERE h1.alert_id = a.id
                    AND (h1.product_code = :code OR p1.name ILIKE :name OR p1.name_bn ILIKE :name))`,
      ];
      const params: Record<string, unknown> = {
        code: text.toUpperCase(),
        name: `%${text.replace(/[%_\\]/g, '\\$&')}%`,
      };
      const trade = /^#?(\d{1,10})$/.exec(text);
      if (trade && Number(trade[1]) <= MAX_TRADE) {
        parts.push(
          'EXISTS (SELECT 1 FROM surveillance_hits h WHERE h.alert_id = a.id AND h.trade_id = :trade)',
        );
        params.trade = Number(trade[1]);
      }
      const columns = [
        'a.account_id',
        'a.other_account_id',
        'h2.buyer_id',
        'h2.seller_id',
      ];
      columns.forEach((column, i) => {
        const who = this.search.condition(column, text, `A${i}`);
        if (!who) return;
        Object.assign(params, who.params);
        parts.push(
          column.startsWith('h2.')
            ? `EXISTS (SELECT 1 FROM surveillance_hits h2 WHERE h2.alert_id = a.id AND ${who.sql})`
            : who.sql,
        );
      });
      qb.andWhere(`(${parts.join(' OR ')})`, params);
    }
    const [rows, total] = await qb.getManyAndCount();
    return new Paginated(await this.dtos(rows), total, q);
  }

  async one(id: string): Promise<AlertDetailDto> {
    const row = await this.alerts.findOneBy({ id });
    if (!row) throw notFound();
    const [dto] = await this.dtos([row]);
    const hits = await this.hits.find({
      where: { alertId: id },
      order: { tradeId: 'DESC' },
      take: TRADES_SHOWN,
    });
    const [names, products] = await Promise.all([
      this.people.names(hits.flatMap((h) => [h.buyerId, h.sellerId])),
      this.products.findBy({
        code: In([...new Set(hits.map((h) => h.productCode))]),
      }),
    ]);
    const person = (id: string) => ({ id, fullName: names.get(id) ?? '' });
    const productOf = new Map(
      products.map((p) => [
        p.code,
        { code: p.code, name: p.name, nameBn: p.nameBn },
      ]),
    );
    return Object.assign(dto!, {
      trades: hits.map((h) => ({
        tradeId: h.tradeId,
        tradedAt: h.tradedAt,
        product: productOf.get(h.productCode) ?? {
          code: h.productCode,
          name: h.productCode,
        },
        buyer: person(h.buyerId),
        seller: person(h.sellerId),
        figures: h.figures,
      })),
    });
  }

  /** An auditor closes an open alert with what they found. */
  async close(
    actor: AuthUser,
    id: string,
    dto: CloseAlertDto,
  ): Promise<AlertDetailDto> {
    await this.dataSource.transaction(async (m) => {
      const row = await m.findOne(SurveillanceAlert, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw notFound();
      if (row.status !== AlertStatus.OPEN) {
        throw new ConflictException({
          message: 'This alert is already closed',
          code: ErrorCode.ALERT_CLOSED,
        });
      }
      await m.update(
        SurveillanceAlert,
        { id },
        {
          status: AlertStatus.CLOSED,
          outcome: dto.outcome,
          note: dto.note.trim(),
          closedById: actor.id,
          closedAt: new Date(),
        },
      );
    });
    return this.one(id);
  }

  private async dtos(rows: SurveillanceAlert[]): Promise<AlertDto[]> {
    if (rows.length === 0) return [];
    const [names, products] = await Promise.all([
      this.people.names(
        rows.flatMap((r) =>
          [r.accountId, r.otherAccountId, r.closedById].filter(
            (x): x is string => !!x,
          ),
        ),
      ),
      this.products.findBy({
        code: In(rows.flatMap((r) => (r.productCode ? [r.productCode] : []))),
      }),
    ]);
    const productOf = new Map(products.map((p) => [p.code, p]));
    const person = (id: string) => ({ id, fullName: names.get(id) ?? '' });
    return rows.map((r) => {
      const p = r.productCode ? productOf.get(r.productCode) : undefined;
      return {
        id: r.id,
        rule: r.rule,
        status: r.status,
        product: p ? { code: p.code, name: p.name, nameBn: p.nameBn } : null,
        accounts: [r.accountId, r.otherAccountId]
          .filter((x): x is string => !!x)
          .map(person),
        figures: r.figures,
        hits: r.hits,
        raisedAt: r.raisedAt,
        lastSeenAt: r.lastSeenAt,
        endedAt: r.endedAt,
        outcome: r.outcome,
        note: r.note,
        closedBy: r.closedById ? person(r.closedById) : null,
        closedAt: r.closedAt,
      };
    });
  }
}
