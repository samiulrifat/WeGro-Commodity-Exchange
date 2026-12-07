import { Injectable, Logger } from '@nestjs/common';
import { DataSource, type EntityManager, IsNull } from 'typeorm';
import {
  NotificationCategory,
  NotificationKind,
} from '../notifications/notification.enums';
import { NotificationWriter } from '../notifications/notification-writer';
import { Role } from '../users/roles';
import { SurveillanceAlert } from './entities/surveillance-alert.entity';
import { SurveillanceHit } from './entities/surveillance-hit.entity';
import { AlertRule, AlertStatus } from './surveillance.enums';
import type { CheckedTrade, Finding } from './surveillance.rules';

/** In English, for the notification's title (the app words its own). */
const RULE_TITLES: Record<AlertRule, string> = {
  [AlertRule.PRICE_FAR]: 'a trade far from the recent price',
  [AlertRule.PAIR_TRADING]: 'two accounts that keep trading together',
  [AlertRule.PRICE_MOVE]: 'a sudden price move',
  [AlertRule.HOLDING]: 'one account holding most of a product',
};

/**
 * Turns findings into alerts: a new one, or the same subject's open alert
 * brought up to date. Only a new alert is told to auditors.
 */
@Injectable()
export class AlertWriter {
  private readonly logger = new Logger(AlertWriter.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly writer: NotificationWriter,
  ) {}

  /**
   * A trade set a rule off: it is added to the subject's open alert, or
   * raises one. Returns the new alert's id, or null.
   */
  async trade(
    m: EntityManager,
    f: Finding,
    t: CheckedTrade,
  ): Promise<string | null> {
    if (await m.existsBy(SurveillanceHit, { rule: f.rule, tradeId: t.id })) {
      return null;
    }
    const open = await this.openAlert(m, f);
    let id: string;
    if (open) {
      id = open.id;
      await m.update(
        SurveillanceAlert,
        { id },
        {
          figures: f.figures,
          lastSeenAt: t.tradedAt,
          hits: () => 'hits + 1',
        },
      );
    } else {
      id = await this.insert(m, f, t.tradedAt);
    }
    await m.insert(SurveillanceHit, {
      alertId: id,
      rule: f.rule,
      tradeId: t.id,
      productCode: t.productCode,
      buyerId: t.buyerId,
      sellerId: t.sellerId,
      tradedAt: t.tradedAt,
      figures: f.figures,
    });
    return open ? null : id;
  }

  /**
   * An account still holds too much: its alert is brought up to date while
   * open. Once closed, it stays quiet until the account has dropped below
   * the threshold and come back over it. Returns the new alert's id, or null.
   */
  async holding(
    m: EntityManager,
    f: Finding,
    now: Date,
  ): Promise<string | null> {
    const last = await m.findOne(SurveillanceAlert, {
      where: [
        { rule: f.rule, subjectKey: f.subjectKey, status: AlertStatus.OPEN },
        { rule: f.rule, subjectKey: f.subjectKey, endedAt: IsNull() },
      ],
      order: { raisedAt: 'DESC' },
    });
    if (last?.status === AlertStatus.OPEN) {
      await m.update(
        SurveillanceAlert,
        { id: last.id },
        { figures: f.figures, lastSeenAt: now, endedAt: null },
      );
      return null;
    }
    if (last) return null;
    return this.insert(m, f, now);
  }

  /** Tells auditors of each new alert, after it is saved. Never throws. */
  async tell(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    try {
      const m = this.dataSource.manager;
      const auditors = await this.writer.withRole(m, [Role.AUDITOR]);
      const rows: Array<{
        id: string;
        rule: AlertRule;
        name: string | null;
        name_bn: string | null;
      }> = await m.query(
        `SELECT a.id, a.rule, p.name, p.name_bn
           FROM surveillance_alerts a LEFT JOIN products p ON p.code = a.product_code
          WHERE a.id = ANY($1::uuid[])`,
        [ids],
      );
      for (const a of rows) {
        await this.writer.send(m, auditors, {
          category: NotificationCategory.ACTION,
          kind: NotificationKind.SURVEILLANCE_ALERT,
          title: `Surveillance alert: ${RULE_TITLES[a.rule]}${a.name ? ` (${a.name})` : ''}`,
          body: 'Review it and close it with a note.',
          params: { rule: a.rule, product: a.name, productBn: a.name_bn },
          subject: { type: 'surveillance-alert', id: a.id },
          key: `surveillance-alert:${a.id}`,
        });
      }
    } catch (error) {
      this.logger.error(
        `Notification surveillance.alert failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private openAlert(m: EntityManager, f: Finding) {
    return m.findOne(SurveillanceAlert, {
      where: {
        rule: f.rule,
        subjectKey: f.subjectKey,
        status: AlertStatus.OPEN,
      },
      lock: { mode: 'pessimistic_write' },
    });
  }

  private async insert(
    m: EntityManager,
    f: Finding,
    seenAt: Date,
  ): Promise<string> {
    const row = await m.save(
      m.create(SurveillanceAlert, {
        rule: f.rule,
        subjectKey: f.subjectKey,
        productCode: f.productCode,
        accountId: f.accountId,
        otherAccountId: f.otherAccountId,
        figures: f.figures,
        hits: 1,
        lastSeenAt: seenAt,
      }),
    );
    return row.id;
  }
}
