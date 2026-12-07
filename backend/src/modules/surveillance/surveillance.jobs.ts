import { Injectable } from '@nestjs/common';
import {
  ScheduledJob,
  type ScheduledJobRunner,
} from '../../common/jobs/scheduled-job';
import { HoldingWatch } from './holding-watch';
import { TradeWatch } from './trade-watch';

/** Checks new trades against the three trade rules, within a minute of each. */
@Injectable()
@ScheduledJob({
  name: 'surveillance-trades',
  description:
    'Checks new trades for prices far from recent ones, sudden moves and pairs that keep trading',
  every: 'SURVEILLANCE_TRADES_MS',
})
export class SurveillanceTradesJob implements ScheduledJobRunner {
  constructor(private readonly watch: TradeWatch) {}

  run(): Promise<number> {
    return this.watch.run();
  }
}

/** Checks who holds most of a product's receipts, bids or asks. */
@Injectable()
@ScheduledJob({
  name: 'surveillance-holdings',
  description:
    'Checks for one account holding most of a product’s receipts, bids or asks',
  every: 'SURVEILLANCE_HOLDINGS_MS',
})
export class SurveillanceHoldingsJob implements ScheduledJobRunner {
  constructor(private readonly watch: HoldingWatch) {}

  run(): Promise<number> {
    return this.watch.run();
  }
}
