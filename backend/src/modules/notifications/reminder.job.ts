import { Injectable, Logger } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { poishaToTaka } from '../../blockchain/utils/money';
import { bdDate } from '../../common/time/bd-dates';
import {
  ScheduledJob,
  type ScheduledJobRunner,
} from '../../common/jobs/scheduled-job';
import { type Note, NotificationWriter } from './notification-writer';
import { NotificationCategory, NotificationKind } from './notification.enums';

const { REMINDER } = NotificationCategory;
const DAY_MS = 86_400_000;
/** A deal's payment deadline: this long before. */
const DEADLINE_LEAD = '24 hours';
/** Receipt storage: this long before. */
const EXPIRY_LEAD_DAYS = 7;

type Item = { userId: string; note: Note };

/**
 * Time-based reminders, by the ledger's clock. Each run asks, per kind, for
 * the records inside its reminder window (one index-backed query each) and
 * sends what has not been sent: every reminder's key names its occasion, so
 * a reminder goes out once however often the job runs. A deadline that is
 * moved (an extended receipt) is a new occasion.
 */
@Injectable()
@ScheduledJob({
  name: 'reminders',
  description:
    'Sends reminders before deal payment deadlines and expiring storage',
  every: 'REMINDER_SWEEP_MS',
})
export class ReminderJob implements ScheduledJobRunner {
  private readonly logger = new Logger(ReminderJob.name);
  private running?: Promise<number>;

  constructor(
    private readonly dataSource: DataSource,
    private readonly writer: NotificationWriter,
    private readonly clock: ChainClock,
  ) {}

  /** Sends the reminders due now; returns how many were new. */
  run(): Promise<number> {
    this.running ??= this.sweep().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async sweep(): Promise<number> {
    const now = await this.clock.now();
    // Independent reads, each on its own pooled connection, then one insert
    // (atomic by itself; the dedupe key makes a repeat harmless).
    const m = this.dataSource.manager;
    const batches = await Promise.all([
      this.deals(m, now),
      this.receipts(m, now),
    ]);
    const sent = await this.writer.sendMany(m, batches.flat());
    if (sent > 0) this.logger.log(`Sent ${sent} reminder(s)`);
    return sent;
  }

  private async deals(m: EntityManager, now: Date): Promise<Item[]> {
    const rows: Array<{
      id: string;
      buyer_id: string;
      amount: string;
      payment_due_at: Date;
    }> = await m.query(
      `SELECT id, buyer_id, (unit_price * quantity)::text AS amount, payment_due_at FROM offers
        WHERE status = 'approved' AND paused_remaining IS NULL AND payment_due_at > $1
          AND payment_due_at <= $1::timestamptz + interval '${DEADLINE_LEAD}'`,
      [now],
    );
    return rows.map((r) => ({
      userId: r.buyer_id,
      note: {
        category: REMINDER,
        kind: NotificationKind.DEAL_PAYMENT_DUE,
        title: `Payment for deal #${r.id} is due soon`,
        body: `${poishaToTaka(BigInt(r.amount))} taka by ${utc(r.payment_due_at)} UTC, or the deal lapses`,
        params: {
          offerId: r.id,
          amount: poishaToTaka(BigInt(r.amount)),
          paymentDueAt: r.payment_due_at.toISOString(),
        },
        subject: { type: 'offer', id: r.id },
        key: `deal:${r.id}:due`,
      },
    }));
  }

  /** Storage ending within 7 days: the owner and the site's operators. */
  private async receipts(m: EntityManager, now: Date): Promise<Item[]> {
    const today = bdDate(now);
    const until = bdDate(new Date(now.getTime() + EXPIRY_LEAD_DAYS * DAY_MS));
    const rows: Array<{
      id: string;
      expires_on: string;
      owner_id: string;
      operators: string[] | null;
      quantity: string;
      produce_code: string;
      produce: string | null;
      produce_bn: string | null;
    }> = await m.query(
      `SELECT r.id, to_char(r.expires_on, 'YYYY-MM-DD') AS expires_on, r.owner_id,
              r.quantity, r.produce_code,
              pt.name AS produce, pt.name_bn AS produce_bn,
              (SELECT array_agg(w.operator_id) FROM warehouse_operators w WHERE w.site_id = r.site_id) AS operators
         FROM warehouse_receipts r
         LEFT JOIN produce_types pt ON pt.code = r.produce_code
        WHERE r.status IN ('issued', 'listed')
          AND r.expires_on >= $1::date AND r.expires_on <= $2::date`,
      [today, until],
    );
    return rows.flatMap((r) => {
      const note: Note = {
        category: REMINDER,
        kind: NotificationKind.RECEIPT_EXPIRING,
        title: `Storage of ${r.quantity} ${r.produce_code} ends on ${r.expires_on}`,
        body: 'Re-check and extend the receipt, sell, or collect the goods',
        params: {
          quantity: r.quantity,
          produce: r.produce ?? r.produce_code,
          produceBn: r.produce_bn,
          expiresOn: r.expires_on,
        },
        subject: { type: 'receipt', id: r.id.trim() },
        key: `receipt:${r.id.trim()}:expiring:${r.expires_on}`,
      };
      return [...new Set([r.owner_id, ...(r.operators ?? [])])]
        .filter((u): u is string => !!u)
        .map((userId) => ({ userId, note }));
    });
  }
}

const utc = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ');
