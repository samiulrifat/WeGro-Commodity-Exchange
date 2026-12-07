import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AlertWriter } from './alert-writer';
import { SurveillanceSettingsService } from './surveillance-settings.service';
import { AlertRule, HoldingMeasure } from './surveillance.enums';
import { type Holding, holdings } from './surveillance.rules';

/**
 * Checks who holds how much of each product: kg in issued receipts, and
 * kg left in open bids and in open asks. An alert whose account no longer
 * holds that much is marked as ended (it stays for the auditor to close).
 */
@Injectable()
export class HoldingWatch {
  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: SurveillanceSettingsService,
    private readonly alerts: AlertWriter,
  ) {}

  /** Returns how many alerts were raised. */
  async run(): Promise<number> {
    const s = await this.settings.current();
    if (!s.holdingEnabled) return 0;
    const rows = await this.dataSource.query<
      Array<{
        measure: HoldingMeasure;
        product: string;
        account: string;
        held: string;
      }>
    >(
      `SELECT $1 AS "measure", "product_code" AS "product", "owner_id" AS "account",
              SUM("quantity")::text AS "held"
         FROM "warehouse_receipts"
        WHERE "status" = 'issued' AND "product_code" IS NOT NULL
        GROUP BY "product_code", "owner_id"
       UNION ALL
       SELECT CASE "side" WHEN 'bid' THEN $2 ELSE $3 END, "product_code", "participant_id",
              SUM("remaining")::text
         FROM "orders"
        WHERE "status" = 'open'
        GROUP BY "side", "product_code", "participant_id"`,
      [HoldingMeasure.RECEIPTS, HoldingMeasure.BIDS, HoldingMeasure.ASKS],
    );
    const found = holdings(
      rows.map((r): Holding => ({
        measure: r.measure,
        productCode: r.product,
        accountId: r.account,
        held: Number(r.held),
      })),
      s,
    );
    const now = new Date();
    const raised: string[] = [];
    await this.dataSource.transaction(async (m) => {
      for (const f of found) {
        const id = await this.alerts.holding(m, f, now);
        if (id) raised.push(id);
      }
      await m.query(
        `UPDATE "surveillance_alerts" SET "ended_at" = $1
          WHERE "rule" = $2 AND "ended_at" IS NULL AND NOT ("subject_key" = ANY($3::text[]))`,
        [now, AlertRule.HOLDING, found.map((f) => f.subjectKey)],
      );
    });
    await this.alerts.tell(raised);
    return raised.length;
  }
}
