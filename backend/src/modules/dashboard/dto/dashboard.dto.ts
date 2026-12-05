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

  @ApiProperty({ example: 'Pay-in' })
  title: string;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: 'BOGURA',
  })
  detail: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: DashRefDto,
    description: 'Who it concerns',
  })
  person: DashRefDto | null;

  @ApiProperty({ description: 'Waiting since' })
  since: Date;

  @ApiProperty({
    type: 'object',
    additionalProperties: {
      oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
      nullable: true,
    },
    example: { amount: '5000.00' },
    description:
      "The item's values, by queue key, for wording it in any language (money in taka)",
  })
  params: Record<string, string | number | boolean | null>;
}

export class QueueDto {
  @ApiProperty({ example: 'pay-ins.to-record' })
  key: string;

  @ApiProperty({
    example: 'Traders’ pay-ins to check against the bank statement',
  })
  title: string;

  @ApiProperty({ example: 'admin', description: 'Who acts on it' })
  actionBy: string;

  @ApiProperty()
  count: number;

  @ApiProperty({ type: [QueueItemDto], description: 'The 5 waiting longest' })
  oldest: QueueItemDto[];
}

export class FiguresDto {
  @ApiProperty({ description: 'The value of every trade, all time' })
  traded: string;

  @ApiProperty({ description: 'Trading fees, both sides, all time' })
  feesEarned: string;

  @ApiProperty({ description: 'Withdrawals paid to traders and confirmed' })
  paidOut: string;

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
  traded: string[];

  @ApiProperty({ type: [String] })
  paidOut: string[];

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
