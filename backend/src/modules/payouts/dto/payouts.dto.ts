import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { NamedCodeDto, PersonRefDto } from '../../../common/dto/refs.dto';
import { SEARCH_MAX_LENGTH } from '../../users/person-search';

const Text = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.normalize('NFC').trim().replace(/\s+/g, ' ')
      : value,
  );

/** Which payouts: still to pay, or paid. */
export const PAYOUT_TABS = ['to-pay', 'paid'] as const;
export type PayoutTab = (typeof PAYOUT_TABS)[number];

export class ListPayoutsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: PAYOUT_TABS, default: 'to-pay' })
  @IsOptional()
  @IsIn(PAYOUT_TABS)
  tab: PayoutTab = 'to-pay';

  @ApiPropertyOptional({
    description:
      'Which seller: a mobile number, an NID, or whole words of their name',
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;
}

/** One of a trade's Other Costs, coming off the seller's Final Payable. */
export class AddTradeCostDto {
  @ApiProperty({ example: 'Transport to the gate', maxLength: 200 })
  @Text()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  description: string;

  @ApiProperty({ example: '350', description: 'Taka' })
  @Matches(/^[1-9]\d{0,13}(\.\d{1,2})?$|^0\.(0[1-9]|[1-9]\d?)$/, {
    message: 'amount must be taka above zero, e.g. "350" or "350.50"',
  })
  amount: string;
}

export class PaySellerDto {
  @ApiProperty({
    example: 'BEFTN 20261215 77120',
    description: 'The reference of the transfer to the seller; used once',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  paymentReference: string;
}

export class SetCommissionDto {
  @ApiProperty({
    example: '1',
    description: 'Percent of each trade, 0 to 10, up to two decimal places',
  })
  @Matches(/^(10(\.0{1,2})?|\d(\.\d{1,2})?)$/, {
    message: 'percent must be 0 to 10, with at most two decimal places',
  })
  percent: string;
}

export class CommissionDto {
  @ApiProperty({
    example: '1.00',
    description: 'Percent taken from each trade paid from now on',
  })
  percent: string;

  @ApiProperty({ example: 100 })
  basisPoints: number;
}

export class TradeCostDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ example: '350.00' })
  amount: string;

  @ApiProperty({ type: PersonRefDto })
  addedBy: PersonRefDto;

  @ApiProperty()
  addedAt: Date;
}

/** Where the seller is paid: their verified bank account. */
export class PayoutAccountDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  holderName: string;

  @ApiProperty()
  bankName: string;

  @ApiProperty()
  branchName: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  districtName: string | null;

  @ApiProperty({
    description: 'In full for the seller and those who pay them',
  })
  accountNumber: string;

  @ApiProperty()
  routingNumber: string;
}

/**
 * What a paid trade's seller is owed and whether they were paid: the
 * Realized Payable (the trade's price), WeGro's commission at the rate the
 * trade was realized at, Accounts' Other Costs, and the Final Payable left.
 */
export class PayoutDto {
  @ApiProperty()
  tradeId: number;

  @ApiProperty({ type: NamedCodeDto })
  product: NamedCodeDto;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ type: PersonRefDto })
  seller: PersonRefDto;

  @ApiProperty({ description: 'When Accounts confirmed the buyer paid' })
  realizedAt: Date;

  @ApiProperty({ example: '29500.00', description: 'The trade’s price' })
  realized: string;

  @ApiProperty({ example: 100 })
  commissionBps: number;

  @ApiProperty({ example: '295.00' })
  commission: string;

  @ApiProperty({ type: [TradeCostDto] })
  costs: TradeCostDto[];

  @ApiProperty({ example: '350.00' })
  costsTotal: string;

  @ApiProperty({
    example: '28855.00',
    description: 'Realized, less commission and Other Costs',
  })
  finalPayable: string;

  @ApiProperty({ enum: ['to_pay', 'paid'] })
  status: 'to_pay' | 'paid';

  @ApiPropertyOptional({
    type: PayoutAccountDto,
    nullable: true,
    description:
      'The verified account it is paid into (once paid, the one it went to); null until the seller has one',
  })
  bankAccount: PayoutAccountDto | null;

  @ApiPropertyOptional({ type: Date, nullable: true })
  paidOutAt: Date | null;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  paidOutBy: PersonRefDto | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The transfer’s reference (the office only)',
  })
  reference?: string | null;
}
