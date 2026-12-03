import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import type { TxResult } from '../../blockchain/tx/transaction.service';
import { ExpiryJob } from '../../common/jobs/expiry-job';
import { ScheduledJob } from '../../common/jobs/scheduled-job';
import { Order } from './entities/order.entity';
import { OrderStatus } from './orders.enums';
import { OrdersService } from './orders.service';

/**
 * Carries on matching orders that paused at the ledger's per-transaction
 * limit, oldest first, until none still crosses. Placing an order carries
 * on a few times at once; this takes whatever is left.
 */
@Injectable()
@ScheduledJob({
  name: 'order-matching',
  description: 'Carries on matching orders that paused at the ledger’s limit',
  every: 'EXPIRY_SWEEP_MS',
})
export class OrderMatchingJob extends ExpiryJob<string> {
  constructor(
    clock: ChainClock,
    receipts: ReceiptApplier,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly service: OrdersService,
  ) {
    super(OrderMatchingJob.name, clock, receipts);
  }

  protected async dueIds(_chainNow: Date, limit: number): Promise<string[]> {
    const rows = await this.orders.find({
      where: { status: OrderStatus.OPEN, needsMatching: true },
      select: { id: true },
      order: { createdAt: 'ASC' },
      take: limit,
    });
    return rows.map((r) => r.id);
  }

  protected expire(id: string): Promise<TxResult> {
    return this.service.matchMore(id);
  }
}
