import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { NamedCodeDto, PersonRefDto } from '../../../common/dto/refs.dto';
import { SEARCH_MAX_LENGTH } from '../../users/person-search';
import { LenderKind } from '../../lenders/entities/lender.entity';
import {
  LOAN_TABS,
  type LoanStep,
  type LoanTab,
  LoanStatus,
} from '../loans.enums';

const Text = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.normalize('NFC').trim().replace(/\s+/g, ' ')
      : value,
  );

const TAKA = /^[1-9]\d{0,13}(\.\d{1,2})?$/;

export class ListLoansQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: LOAN_TABS, default: 'waiting' })
  @IsOptional()
  @IsIn(LOAN_TABS)
  tab: LoanTab = 'waiting';

  @ApiPropertyOptional({
    description:
      'The borrower (a mobile number, an NID, or whole words of their name), or words of the lender’s or the crop’s name',
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'One lender’s loans' })
  @IsOptional()
  @IsUUID()
  lenderId?: string;

  @ApiPropertyOptional({ description: 'One receipt’s loans, of every tab' })
  @IsOptional()
  @Matches(/^0x[0-9a-f]{64}$/i)
  receiptId?: string;
}

export class ApplyLoanDto {
  @ApiProperty({ description: 'A New Loan receipt of yours' })
  @Matches(/^0x[0-9a-f]{64}$/i, { message: 'receiptId must be a receipt id' })
  receiptId: string;

  @ApiProperty({ format: 'uuid', description: 'WeGro or a partner bank' })
  @IsUUID()
  lenderId: string;

  @ApiProperty({ example: '50000', description: 'Taka asked for' })
  @Matches(TAKA, {
    message: 'amount must be taka above zero, e.g. "50000" or "50000.50"',
  })
  amount: string;

  @ApiProperty({ example: 6, minimum: 1, maximum: 60 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(60)
  termMonths: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Text()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class DeclineLoanDto {
  @ApiProperty({ example: 'The crop is worth too little for this amount' })
  @Text()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

/** A loan's terms: what is lent, its rate and its due date. */
export class LoanTermsDto {
  @ApiProperty({ example: '50000', description: 'Taka lent' })
  @Matches(TAKA, {
    message: 'amount must be taka above zero, e.g. "50000" or "50000.50"',
  })
  amount: string;

  @ApiProperty({
    example: '12',
    description: 'Interest, percent a year, 0 to 100, up to two places',
  })
  @Matches(/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/, {
    message: 'ratePercent must be 0 to 100, with at most two decimal places',
  })
  ratePercent: string;

  @ApiProperty({
    example: '2027-06-30',
    description:
      'Repaid by the end of this day; a default may be claimed from the next',
  })
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dueDate must be YYYY-MM-DD' })
  dueDate: string;
}

/** CRM's terms for a WeGro loan: an amount up to what was asked. */
export class RecommendLoanDto extends LoanTermsDto {}

export class PaymentReferenceDto {
  @ApiProperty({
    example: 'BEFTN 20261216 88120',
    description: 'The reference of the payment to the seller; used once',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  paymentReference: string;
}

/** A partner bank's approval: its terms and the payment reference. */
export class ApproveLoanDto extends LoanTermsDto {
  @ApiProperty({
    example: 'BEFTN 20261216 88120',
    description: 'The reference of the payment to the seller; used once',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  paymentReference: string;
}

/** Operations records a WeGro application for CRM, with a note if any. */
export class RecordLoanDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Text()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** Accounts disburses a WeGro loan: the payment's reference. */
export class DisburseLoanDto extends PaymentReferenceDto {}

/** Accounts sends a WeGro loan's terms back to CRM. */
export class SendBackLoanDto {
  @ApiProperty({ example: 'The rate is above what we offer this crop' })
  @Text()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

/** Terms CRM recommended, while they wait for the seller or Accounts. */
export class RecommendedTermsDto {
  @ApiProperty({ example: '40000.00' })
  amount: string;

  @ApiProperty({ example: '12.00' })
  ratePercent: string;

  @ApiProperty({ example: '2027-06-30' })
  dueOn: string;

  @ApiProperty({ description: 'All that was asked' })
  full: boolean;
}

/** What a lender's side sees of whom they lend to. */
export class BorrowerDetailsDto {
  @ApiProperty()
  phone: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  district: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  nid: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '1990-01-31' })
  dateOfBirth: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  address: string | null;
}

export class LoanReceiptDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ type: NamedCodeDto })
  product: NamedCodeDto;

  @ApiProperty({ description: 'Kilograms under it' })
  kg: number;

  @ApiProperty({
    description: 'Kilograms in each of its units: it moves in whole units',
    example: 50,
  })
  unitKg: number;

  @ApiProperty({ example: 'Bogura Central Warehouse' })
  site: string;
}

export class LoanLenderDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: LenderKind, enumName: 'LenderKind' })
  kind: LenderKind;

  @ApiProperty()
  name: string;

  @ApiProperty()
  nameBn: string;
}

export class LoanDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: LoanStatus, enumName: 'LoanStatus' })
  status: LoanStatus;

  @ApiProperty({ type: LoanReceiptDto })
  receipt: LoanReceiptDto;

  @ApiProperty({ type: LoanLenderDto })
  lender: LoanLenderDto;

  @ApiProperty({ type: PersonRefDto })
  borrower: PersonRefDto;

  @ApiPropertyOptional({
    type: BorrowerDetailsDto,
    nullable: true,
    description: 'For the lender’s side only',
  })
  borrowerDetails: BorrowerDetailsDto | null;

  @ApiProperty({ example: '50000.00', description: 'Taka asked for' })
  amountAsked: string;

  @ApiProperty()
  termMonths: number;

  @ApiPropertyOptional({ nullable: true, type: String })
  note: string | null;

  @ApiProperty()
  appliedAt: Date;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  decidedBy: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  decidedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  declineReason: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '50000.00' })
  amount: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '12.00' })
  ratePercent: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '2027-06-30' })
  dueOn: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '2975.34',
    description:
      'Simple interest from the day it was lent to the due date, as a guide',
  })
  interest: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '52975.34',
    description: 'The amount lent and its interest, at the due date',
  })
  amountDue: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'For the lender’s side only',
  })
  paymentReference: string | null;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  closedBy: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  closedAt: Date | null;

  @ApiProperty({
    description: 'Past its due date and not repaid: the lender may claim it',
  })
  defaultClaimable: boolean;

  @ApiProperty({ description: 'The caller decides it, for the lender' })
  lenderSide: boolean;

  @ApiPropertyOptional({
    enum: ['operations', 'crm', 'seller', 'accounts'],
    nullable: true,
    description:
      'A WeGro application: whose step it waits for (null when none, or a bank’s)',
  })
  waitingFor: LoanStep | null;

  @ApiProperty({ description: 'The step it waits for is the caller’s' })
  myStep: boolean;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  recordedBy: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  recordedAt: Date | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Operations’ note; not for the seller',
  })
  recordNote: string | null;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  recommendedBy: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  recommendedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  acceptedAt: Date | null;

  @ApiPropertyOptional({
    type: RecommendedTermsDto,
    nullable: true,
    description: 'CRM’s terms, until Accounts disburses them',
  })
  recommended: RecommendedTermsDto | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Why Accounts last sent the terms back; office only',
  })
  sentBackReason: string | null;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  sentBackBy: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  sentBackAt: Date | null;
}
