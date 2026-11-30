import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

class DashRefDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;
}

export class QueueItemDto {
  @ApiProperty({ description: 'The record id, for linking' })
  id: string;

  @ApiProperty({ example: 'Offer #12 on Maize Bogura' })
  title: string;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '2000 kg at 31.00',
  })
  detail: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: DashRefDto,
    description: 'Who it concerns',
  })
  person: DashRefDto | null;

  @ApiProperty({ description: 'Waiting since (or due at, for deadlines)' })
  since: Date;

  @ApiProperty({
    type: 'object',
    additionalProperties: {
      oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
      nullable: true,
    },
    example: { id: 12, quantity: '2000', produce: 'MAIZE', unitPrice: '31.00' },
    description:
      "The item's values, by queue key, for wording it in any language (money in taka)",
  })
  params: Record<string, string | number | boolean | null>;
}

export class QueueDto {
  @ApiProperty({ example: 'offers.pending' })
  key: string;

  @ApiProperty({ example: 'Offers awaiting approval' })
  title: string;

  @ApiProperty({ example: 'admin', description: 'Who acts on it' })
  actionBy: string;

  @ApiProperty()
  count: number;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'number' },
    example: { overdue: 2 },
    description: 'Urgent subsets: overdue, expiringSoon (24 h)',
  })
  urgent?: Record<string, number>;

  @ApiProperty({ type: [QueueItemDto], description: 'The 5 waiting longest' })
  oldest: QueueItemDto[];
}

export class FiguresDto {
  @ApiProperty({ description: 'Delivered deals, all time' })
  salesDelivered: string;

  @ApiProperty({
    description: 'Platform fees: buyers’ on payment, sellers’ on payout',
  })
  feesEarned: string;

  @ApiProperty({ description: 'Paid to sellers, less their fees' })
  sellerPayouts: string;

  @ApiProperty({ description: 'Receipts whose goods are still stored' })
  receiptsStored: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    example: { seller: 120, buyer: 340 },
    description: 'Verified participants by role',
  })
  participants: Record<string, number>;
}

export class TrendsDto {
  @ApiProperty({
    type: [String],
    example: ['2025-11', '2025-12'],
    description: 'Bangladesh calendar months',
  })
  months: string[];

  @ApiProperty({ type: [String] })
  salesDelivered: string[];

  @ApiProperty({ type: [String] })
  sellerPayouts: string[];

  @ApiProperty({ type: [Number] })
  receiptsIssued: number[];
}

export class DashboardDto {
  @ApiProperty({
    description: "The ledger's time the live parts were computed at",
  })
  asOf: Date;

  @ApiProperty({
    type: [QueueDto],
    description: 'The queues your role acts on or oversees',
  })
  queues: QueueDto[];

  @ApiProperty({ type: FiguresDto })
  figures: FiguresDto;

  @ApiProperty({ type: TrendsDto, description: 'Last 12 months, oldest first' })
  trends: TrendsDto;

  @ApiProperty({
    description: 'When figures and trends were computed (cached up to 60 s)',
  })
  figuresAsOf: Date;
}
