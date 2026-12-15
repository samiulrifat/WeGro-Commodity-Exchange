import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThanOrEqual, Repository } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import type { TxResult } from '../../blockchain/tx/transaction.service';
import { ExpiryJob } from '../../common/jobs/expiry-job';
import { ScheduledJob } from '../../common/jobs/scheduled-job';
import { Trade } from './entities/trade.entity';
import { TradeStatus } from './orders.enums';
import { TradePaymentsService } from './trade-payments.service';

/** Ends trades left unpaid past their deadline: the crop goes back to the seller. */
@Injectable()
@ScheduledJob({
  name: 'trade-expiry',
  description:
    'Ends trades left unpaid past their deadline, giving the crop back to the seller',
  every: 'EXPIRY_SWEEP_MS',
})
export class TradeExpiryJob extends ExpiryJob<number> {
  constructor(
    clock: ChainClock,
    receipts: ReceiptApplier,
    @InjectRepository(Trade) private readonly trades: Repository<Trade>,
    private readonly service: TradePaymentsService,
  ) {
    super(TradeExpiryJob.name, clock, receipts);
  }

  protected async dueIds(chainNow: Date, limit: number): Promise<number[]> {
    const rows = await this.trades.find({
      where: {
        status: TradeStatus.AWAITING_PAYMENT,
        dueAt: LessThanOrEqual(chainNow),
        // A clock stopped for a proof under review does not run out.
        pausedRemaining: IsNull(),
      },
      select: { id: true },
      order: { dueAt: 'ASC' },
      take: limit,
    });
    return rows.map((r) => r.id);
  }

  protected expire(id: number): Promise<TxResult> {
    return this.service.expire(id);
  }
}
