import { Injectable, Logger } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { bdDate } from '../../common/time/bd-dates';
import {
  ScheduledJob,
  type ScheduledJobRunner,
} from '../../common/jobs/scheduled-job';
import { type Note, NotificationWriter } from './notification-writer';
import { NotificationCategory, NotificationKind } from './notification.enums';

const { REMINDER } = NotificationCategory;
const DAY_MS = 86_400_000;
/** Receipt storage: this long before. */
const EXPIRY_LEAD_DAYS = 7;

type Item = { userId: string; note: Note };

/**
 * Time-based reminders, by the ledger's clock. Each run asks for the
 * records inside the reminder window (one index-backed query) and sends
 * what has not been sent: every reminder's key names its occasion, so
 * a reminder goes out once however often the job runs. A deadline that is
 * moved (an extended receipt) is a new occasion.
 */
@Injectable()
@ScheduledJob({
  name: 'reminders',
  description: 'Sends reminders before warehouse storage ends',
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
    // One read, then one insert (atomic by itself; the dedupe key makes a
    // repeat harmless).
    const m = this.dataSource.manager;
    const sent = await this.writer.sendMany(m, await this.receipts(m, now));
    if (sent > 0) this.logger.log(`Sent ${sent} reminder(s)`);
    return sent;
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
        WHERE r.status = 'issued'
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
