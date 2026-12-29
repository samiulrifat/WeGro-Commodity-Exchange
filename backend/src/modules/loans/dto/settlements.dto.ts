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
import { PayoutAccountDto, TradeCostDto } from '../../payouts/dto/payouts.dto';
import { SettlementStatus, SettlementStep } from '../loans.enums';
import { LoanReceiptDto } from './loans.dto';

const Text = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.normalize('NFC').trim().replace(/\s+/g, ' ')
      : value,
  );

const TAKA = /^[1-9]\d{0,13}(\.\d{1,2})?$/;
const RECEIPT = /^0x[0-9a-f]{64}$/i;
const LIST_TABS = ['open', 'settled', 'returned'] as const;
const PAYOUT_TABS = ['to-pay', 'paid'] as const;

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

/** Loan Settlement receipts waiting for Output's first offer. */
export class ListWaitingQueryDto extends SearchQueryDto {}

/** Settlements being agreed, settled, or handed back (by Output or by the seller turning them down). */
export class ListSettlementsQueryDto extends SearchQueryDto {
  @ApiPropertyOptional({ enum: LIST_TABS, default: 'open' })
  @IsOptional()
  @IsIn(LIST_TABS)
  tab: (typeof LIST_TABS)[number] = 'open';
}

/** Settlements with something over for the seller: still to pay, or paid. */
export class ListSettlementPayoutsQueryDto extends SearchQueryDto {
  @ApiPropertyOptional({ enum: PAYOUT_TABS, default: 'to-pay' })
  @IsOptional()
  @IsIn(PAYOUT_TABS)
  tab: (typeof PAYOUT_TABS)[number] = 'to-pay';
}

/**
 * Output's terms for a Loan Settlement receipt: the loan it pays, what is
 * owed and a price a kg. A new offer, or the answer to the seller's price.
 */
export class OfferSettlementDto {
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
  @ValidateIf((o: OfferSettlementDto) => o.loanId === undefined)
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

/** The seller's answer: a higher price a kg than the one offered. */
export class CounterSettlementDto {
  @ApiProperty({ example: '34', description: 'Taka a kilogram' })
  @Matches(TAKA, {
    message: 'pricePerKg must be taka above zero, e.g. "34" or "34.50"',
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
      'Owed today: what an earlier settlement left owed, else the amount lent with simple interest to today. Filled in for Output, who may change it',
  })
  amountOwed: string;

  @ApiProperty({
    description: 'Whether an earlier settlement paid part of it already',
  })
  partlySettled: boolean;
}

/** A Loan Settlement receipt waiting for Output's first offer. */
export class SettlementWaitingDto {
  @ApiProperty({ type: LoanReceiptDto })
  receipt: LoanReceiptDto;

  @ApiProperty({ type: PersonRefDto })
  seller: PersonRefDto;

  @ApiProperty({ description: 'When the receipt was issued' })
  issuedAt: Date;
}

/** One offer or answer in agreeing a settlement. */
export class SettlementStepDto {
  @ApiProperty({ enum: SettlementStep, enumName: 'SettlementStep' })
  step: SettlementStep;

  @ApiProperty({ enum: ['output', 'seller'] })
  side: 'output' | 'seller';

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  by: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '32.50' })
  pricePerKg: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '25000.00',
    description: 'An offer’s amount owed',
  })
  amountOwed: string | null;

  @ApiProperty()
  at: Date;
}

/** What is over for the seller and whether Accounts paid it. */
export class SettlementPayoutStateDto {
  @ApiProperty({ enum: ['to_pay', 'paid'] })
  status: 'to_pay' | 'paid';

  @ApiProperty({
    example: '9700.00',
    description: 'What is over, less Other Costs (once paid, what was paid)',
  })
  finalPayable: string;

  @ApiPropertyOptional({ type: Date, nullable: true })
  paidOutAt: Date | null;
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
    description:
      'Kilograms WeGro took; while it is being agreed, what it would take at today’s commission rate',
  })
  quantityTaken: number | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '26000.00',
    description: 'What the crop taken was (or would be) worth at the price',
  })
  worth: string | null;

  @ApiPropertyOptional({ nullable: true, type: Number, example: 100 })
  commissionBps: number | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '260.00',
    description: 'WeGro’s commission on the value taken, as on trades',
  })
  commission: string | null;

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
    example: '740.00',
    description:
      'What the crop taken is worth beyond the commission and the loan: paid to the seller by Accounts',
  })
  extra: string | null;

  @ApiProperty({
    type: [SettlementStepDto],
    description: 'Each offer and answer, oldest first',
  })
  steps: SettlementStepDto[];

  @ApiPropertyOptional({
    type: SettlementPayoutStateDto,
    nullable: true,
    description: 'Settled with something over for the seller',
  })
  payout: SettlementPayoutStateDto | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'The receipt WeGro holds now; the seller’s own if all was taken',
  })
  takenReceiptId: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  reason: string | null;

  @ApiProperty({
    type: PersonRefDto,
    description: 'Who in Output started it',
  })
  decidedBy: PersonRefDto;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  confirmedBy: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  decidedAt: Date | null;

  @ApiProperty()
  createdAt: Date;
}

/** A receipt as Output settles it: who holds it, the price guide, what was done. */
export class ReceiptSettlementDto {
  @ApiProperty({ type: LoanReceiptDto })
  receipt: LoanReceiptDto;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  seller: PersonRefDto | null;

  @ApiProperty({
    description:
      'Issued, Loan Settlement, held by a seller and nothing being agreed: Output may offer terms or return it',
  })
  settleable: boolean;

  @ApiProperty({
    example: 100,
    description:
      'WeGro’s commission rate now, in basis points: what a settlement confirmed now takes',
  })
  commissionBps: number;

  @ApiPropertyOptional({ type: PriceGuideDto, nullable: true })
  guide: PriceGuideDto | null;

  @ApiProperty({
    type: [SettleableLoanDto],
    description:
      'For the office while Output may offer terms: the seller’s running WeGro loans on the exchange, oldest first',
  })
  loans: SettleableLoanDto[];

  @ApiProperty({
    type: [SettlementDto],
    description: 'Newest first, those it was taken by among them',
  })
  settlements: SettlementDto[];
}

/**
 * A settled Loan Settlement with something over for the seller: what the
 * crop taken was worth, WeGro's commission, the loan paid, Accounts' Other
 * Costs and the Final Payable left. Kept apart from trades' payouts.
 */
export class SettlementPayoutDto {
  @ApiProperty({ format: 'uuid' })
  settlementId: string;

  @ApiProperty({ type: LoanReceiptDto, description: 'The seller’s receipt' })
  receipt: LoanReceiptDto;

  @ApiProperty({ type: PersonRefDto })
  seller: PersonRefDto;

  @ApiProperty({ description: 'When Output confirmed it' })
  settledAt: Date;

  @ApiProperty({ description: 'Kilograms WeGro took' })
  quantityTaken: number;

  @ApiProperty({ example: '32.50' })
  pricePerKg: string;

  @ApiProperty({ example: '13000.00' })
  worth: string;

  @ApiProperty({ example: 100 })
  commissionBps: number;

  @ApiProperty({ example: '130.00' })
  commission: string;

  @ApiProperty({ example: '10000.00', description: 'The loan it paid' })
  amountOwed: string;

  @ApiProperty({
    example: '2870.00',
    description: 'Worth, less commission and the loan',
  })
  extra: string;

  @ApiProperty({ type: [TradeCostDto] })
  costs: TradeCostDto[];

  @ApiProperty({ example: '350.00' })
  costsTotal: string;

  @ApiProperty({
    example: '2520.00',
    description: 'What is over, less Other Costs',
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
