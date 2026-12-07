import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { takaToPoisha } from '../../blockchain/utils/money';
import { Paginated } from '../../common/dto/pagination.dto';
import type { AuthUser } from '../auth/auth-user';
import { PeopleNames } from '../users/people-names';
import { PersonSearch } from '../users/person-search';
import type {
  ListSettingsChangesQueryDto,
  SettingsChangeDto,
  SurveillanceSettingsBody,
  SurveillanceSettingsDto,
} from './dto/surveillance.dto';
import {
  type SettingsValues,
  SurveillanceSettingsChange,
} from './entities/surveillance-settings-change.entity';
import { SurveillanceSettings } from './entities/surveillance-settings.entity';
import { bpsPercent } from './surveillance.rules';

/** The thresholds as the API gives them (percentages as text). */
export function settingsValues(
  s: Omit<SurveillanceSettings, 'id' | 'updatedById' | 'updatedAt'>,
): SettingsValues {
  return {
    priceFarEnabled: s.priceFarEnabled,
    priceFarPercent: bpsPercent(s.priceFarBps),
    priceFarHours: s.priceFarHours,
    pairEnabled: s.pairEnabled,
    pairTrades: s.pairTrades,
    pairDays: s.pairDays,
    moveEnabled: s.moveEnabled,
    movePercent: bpsPercent(s.moveBps),
    moveMinutes: s.moveMinutes,
    holdingEnabled: s.holdingEnabled,
    holdingPercent: bpsPercent(s.holdingBps),
    holdingMinKg: s.holdingMinKg,
  };
}

/** A percentage (checked as 0.01 to 100) as basis points. */
const bps = (percent: string): number => Number(takaToPoisha(percent));

/** The market-wide surveillance thresholds: admins set them, with a history of each change. */
@Injectable()
export class SurveillanceSettingsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(SurveillanceSettings)
    private readonly settings: Repository<SurveillanceSettings>,
    @InjectRepository(SurveillanceSettingsChange)
    private readonly changes: Repository<SurveillanceSettingsChange>,
    private readonly people: PeopleNames,
    private readonly search: PersonSearch,
  ) {}

  current(): Promise<SurveillanceSettings> {
    return this.settings.findOneByOrFail({ id: 1 });
  }

  async get(): Promise<SurveillanceSettingsDto> {
    const s = await this.current();
    const names = await this.people.names(s.updatedById ? [s.updatedById] : []);
    return {
      ...settingsValues(s),
      updatedBy: s.updatedById
        ? { id: s.updatedById, fullName: names.get(s.updatedById) ?? '' }
        : null,
      updatedAt: s.updatedAt,
    };
  }

  /** Sets every threshold at once; a change is kept in the history. */
  async update(
    actor: AuthUser,
    body: SurveillanceSettingsBody,
  ): Promise<SurveillanceSettingsDto> {
    const next = {
      priceFarEnabled: body.priceFarEnabled,
      priceFarBps: bps(body.priceFarPercent),
      priceFarHours: body.priceFarHours,
      pairEnabled: body.pairEnabled,
      pairTrades: body.pairTrades,
      pairDays: body.pairDays,
      moveEnabled: body.moveEnabled,
      moveBps: bps(body.movePercent),
      moveMinutes: body.moveMinutes,
      holdingEnabled: body.holdingEnabled,
      holdingBps: bps(body.holdingPercent),
      holdingMinKg: body.holdingMinKg,
    };
    await this.dataSource.transaction(async (m) => {
      const before = await m.findOneOrFail(SurveillanceSettings, {
        where: { id: 1 },
        lock: { mode: 'pessimistic_write' },
      });
      const was = settingsValues(before);
      const now = settingsValues(next);
      if (JSON.stringify(was) === JSON.stringify(now)) return;
      await m.update(
        SurveillanceSettings,
        { id: 1 },
        { ...next, updatedById: actor.id },
      );
      await m.insert(SurveillanceSettingsChange, {
        changedById: actor.id,
        before: was,
        after: now,
      });
    });
    return this.get();
  }

  /** Newest first; `q` finds who made the change. */
  async history(
    q: ListSettingsChangesQueryDto,
  ): Promise<Paginated<SettingsChangeDto>> {
    const qb = this.changes
      .createQueryBuilder('c')
      .orderBy('c.id', 'DESC')
      .skip(q.skip)
      .take(q.limit);
    this.search.apply(qb, 'c.changed_by_id', q.q);
    const [rows, total] = await qb.getManyAndCount();
    const names = await this.people.names(rows.map((r) => r.changedById));
    return new Paginated(
      rows.map((r) => ({
        id: Number(r.id),
        changedBy: {
          id: r.changedById,
          fullName: names.get(r.changedById) ?? '',
        },
        changedAt: r.changedAt,
        before: r.before,
        after: r.after,
      })),
      total,
      q,
    );
  }
}
