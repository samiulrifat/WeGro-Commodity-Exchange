import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import type { TxResult } from '../../blockchain/tx/transaction.service';
import { ExpiryJob } from '../../common/jobs/expiry-job';
import { ScheduledJob } from '../../common/jobs/scheduled-job';
import { Order } from './entities/order.entity';
import { OrderStatus } from './orders.enums';
import { OrdersService } from './orders.service';

/** Ends orders past their end date, releasing what they held. */
@Injectable()
@ScheduledJob({
  name: 'order-expiry',
  description: 'Ends orders past their end date, releasing what they held',
  every: 'EXPIRY_SWEEP_MS',
})
export class OrderExpiryJob extends ExpiryJob<string> {
  constructor(
    clock: ChainClock,
    receipts: ReceiptApplier,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly service: OrdersService,
  ) {
    super(OrderExpiryJob.name, clock, receipts);
  }

  protected async dueIds(chainNow: Date, limit: number): Promise<string[]> {
    const rows = await this.orders.find({
      where: { status: OrderStatus.OPEN, expiresAt: LessThanOrEqual(chainNow) },
      select: { id: true },
      order: { expiresAt: 'ASC' },
      take: limit,
    });
    return rows.map((r) => r.id);
  }

  protected expire(id: string): Promise<TxResult> {
    return this.service.expire(id);
  }
}
