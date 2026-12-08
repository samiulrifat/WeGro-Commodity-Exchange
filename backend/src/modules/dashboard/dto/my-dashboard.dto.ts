import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BalanceDto } from '../../cash/dto/cash.dto';
import { OrderDto, TradeDto } from '../../orders/dto/orders.dto';
import { ReceiptDto, SiteDto } from '../../warehouse/dto/warehouse.dto';
import { QueueDto } from './dashboard.dto';

export class OpenOrdersDto {
  @ApiProperty({ description: 'Your open orders, all of them' })
  total: number;

  @ApiProperty({ type: [OrderDto], description: 'The 5 placed last' })
  latest: OrderDto[];
}

export class RecentTradesDto {
  @ApiProperty({ description: 'Your trades, all time' })
  total: number;

  @ApiProperty({
    type: [TradeDto],
    description: 'The 5 latest, your side only',
  })
  latest: TradeDto[];
}

export class HeldReceiptsDto {
  @ApiProperty({ description: 'Receipts you hold with crop in store' })
  total: number;

  @ApiProperty({ description: 'Kilograms on them' })
  kg: number;

  @ApiProperty({
    type: [ReceiptDto],
    description: 'The 5 whose storage term ends first',
  })
  endingFirst: ReceiptDto[];
}

/** A buyer's or seller's trading at a glance. */
export class TradingDto {
  @ApiProperty({ type: BalanceDto })
  balance: BalanceDto;

  @ApiProperty({ type: OpenOrdersDto })
  openOrders: OpenOrdersDto;

  @ApiProperty({ type: RecentTradesDto })
  recentTrades: RecentTradesDto;

  @ApiProperty({ type: HeldReceiptsDto })
  receipts: HeldReceiptsDto;
}

/** A site an operator runs or an inspector covers, and what it holds. */
export class SiteStockDto {
  @ApiProperty({ type: SiteDto })
  site: SiteDto;

  @ApiProperty({ description: 'Receipts with crop in store there' })
  receipts: number;

  @ApiProperty({ description: 'Kilograms in store there' })
  kg: number;
}

export class MyDashboardDto {
  @ApiProperty({ description: "The ledger's time it was worked out at" })
  asOf: Date;

  @ApiProperty({
    type: [QueueDto],
    description:
      'What waits for you or at your sites, each with the 5 waiting longest (or ending first)',
  })
  queues: QueueDto[];

  @ApiProperty({
    type: [String],
    description:
      "Keys of the queues whose items' `since` is when they end, not when they started waiting",
  })
  deadlines: string[];

  @ApiPropertyOptional({
    type: TradingDto,
    nullable: true,
    description: 'For buyers and sellers',
  })
  trading: TradingDto | null;

  @ApiPropertyOptional({
    type: [SiteStockDto],
    nullable: true,
    description: 'For warehouse operators (their site) and inspectors',
  })
  sites: SiteStockDto[] | null;
}
