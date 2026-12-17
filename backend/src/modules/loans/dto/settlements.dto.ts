import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { PersonRefDto } from '../../../common/dto/refs.dto';
import { SEARCH_MAX_LENGTH } from '../../users/person-search';
import { SettlementStatus } from '../loans.enums';
import { LoanReceiptDto } from './loans.dto';

const Text = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.normalize('NFC').trim().replace(/\s+/g, ' ')
      : value,
  );

const TAKA = /^[1-9]\d{0,13}(\.\d{1,2})?$/;
const RECEIPT = /^0x[0-9a-f]{64}$/i;
const DONE_TABS = ['settled', 'returned'] as const;

class SearchQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'The seller (a mobile number, an NID, or whole words of their name), or words of the crop’s name',
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;
}

/** Loan Settlement receipts waiting for Accounts. */
export class ListWaitingQueryDto extends SearchQueryDto {}

/** Settlements done: WeGro took crop, or the receipt went back. */
export class ListSettlementsQueryDto extends SearchQueryDto {
  @ApiPropertyOptional({ enum: DONE_TABS, default: 'settled' })
  @IsOptional()
  @IsIn(DONE_TABS)
  tab: (typeof DONE_TABS)[number] = 'settled';
}

export class SettleLoanDto {
  @ApiProperty({ description: 'A Loan Settlement receipt' })
  @Matches(RECEIPT, { message: 'receiptId must be a receipt id' })
  receiptId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The seller’s running WeGro loan on the exchange it pays; covered, the loan closes and its receipt is For Sale again. Leave out for a loan made outside the exchange',
  })
  @IsOptional()
  @IsUUID()
  loanId?: string;

  @ApiPropertyOptional({
    example: 'WG-LN-2026-0412',
    description:
      'A WeGro loan made outside the exchange: its reference, kept only as a fingerprint. Needed when no loanId is given',
  })
  @ValidateIf((o: SettleLoanDto) => o.loanId === undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  loanReference?: string;

  @ApiProperty({ example: '25000', description: 'Taka owed' })
  @Matches(TAKA, {
    message: 'amountOwed must be taka above zero, e.g. "25000" or "25000.50"',
  })
  amountOwed: string;

  @ApiProperty({ example: '32.50', description: 'Taka a kilogram' })
  @Matches(TAKA, {
    message: 'pricePerKg must be taka above zero, e.g. "32" or "32.50"',
  })
  pricePerKg: string;
}

export class ReturnReceiptDto {
  @ApiProperty({ description: 'A Loan Settlement receipt' })
  @Matches(RECEIPT, { message: 'receiptId must be a receipt id' })
  receiptId: string;

  @ApiProperty({ example: 'No WeGro loan in this seller’s name' })
  @Text()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

/** The market's price a kilogram, as a guide for settling. */
export class PriceGuideDto {
  @ApiProperty({ example: '31.25', description: 'Taka a kilogram' })
  pricePerKg: string;

  @ApiProperty({
    enum: ['last', 'reference'],
    description:
      'The last trade’s price, or the product’s reference price before any',
  })
  basis: 'last' | 'reference';
}

/** A running WeGro loan of the seller that a settlement may pay. */
export class SettleableLoanDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: LoanReceiptDto, description: 'The receipt held for it' })
  receipt: LoanReceiptDto;

  @ApiProperty({ example: '20000.00', description: 'Taka lent' })
  amount: string;

  @ApiProperty({ example: '2027-05-17' })
  dueOn: string;

  @ApiProperty({
    example: '20131.51',
    description:
      'Owed today: what an earlier settlement left owed, else the amount lent with simple interest to today. Filled in for Accounts, who may change it',
  })
  amountOwed: string;

  @ApiProperty({
    description: 'Whether an earlier settlement paid part of it already',
  })
  partlySettled: boolean;
}

/** A Loan Settlement receipt waiting for Accounts. */
export class SettlementWaitingDto {
  @ApiProperty({ type: LoanReceiptDto })
  receipt: LoanReceiptDto;

  @ApiProperty({ type: PersonRefDto })
  seller: PersonRefDto;

  @ApiProperty({ description: 'When the receipt was issued' })
  issuedAt: Date;
}

export class SettlementDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: SettlementStatus, enumName: 'SettlementStatus' })
  status: SettlementStatus;

  @ApiProperty({ type: LoanReceiptDto, description: 'The seller’s receipt' })
  receipt: LoanReceiptDto;

  @ApiProperty({ type: PersonRefDto })
  seller: PersonRefDto;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'For the office (not auditors) and the seller',
  })
  loanReference: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'The WeGro loan on the exchange it paid towards',
  })
  loanId: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '25000.00' })
  amountOwed: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '32.50' })
  pricePerKg: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    description: 'Kilograms WeGro took',
  })
  quantityTaken: number | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '26000.00',
    description: 'What the crop taken was worth at the price',
  })
  worth: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '0.00',
    description: 'Still owed after the crop taken',
  })
  stillOwed: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'The receipt WeGro holds now; the seller’s own if all was taken',
  })
  takenReceiptId: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  reason: string | null;

  @ApiProperty({ type: PersonRefDto })
  decidedBy: PersonRefDto;

  @ApiPropertyOptional({ nullable: true, type: Date })
  decidedAt: Date | null;

  @ApiProperty()
  createdAt: Date;
}

/** A receipt as Accounts settles it: who holds it, the price guide, what was done. */
export class ReceiptSettlementDto {
  @ApiProperty({ type: LoanReceiptDto })
  receipt: LoanReceiptDto;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  seller: PersonRefDto | null;

  @ApiProperty({
    description:
      'Issued, Loan Settlement, held by a seller and nothing on its way: Accounts may settle or return it',
  })
  settleable: boolean;

  @ApiPropertyOptional({ type: PriceGuideDto, nullable: true })
  guide: PriceGuideDto | null;

  @ApiProperty({
    type: [SettleableLoanDto],
    description:
      'For the office while it may be settled: the seller’s running WeGro loans on the exchange, oldest first',
  })
  loans: SettleableLoanDto[];

  @ApiProperty({
    type: [SettlementDto],
    description: 'Newest first, those it was taken by among them',
  })
  settlements: SettlementDto[];
}
