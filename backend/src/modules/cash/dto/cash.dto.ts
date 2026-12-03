import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { PersonRefDto } from '../../../common/dto/refs.dto';
import { PaymentAccountDto } from '../../payment-accounts/dto/payment-account.dto';
import { SubmitProofDto } from '../../payment-proofs/dto/payment-proof.dto';
import { PaymentMethod } from '../../payment-proofs/payment-proof.enums';
import { SEARCH_MAX_LENGTH } from '../../users/person-search';
import { PayInStatus, WithdrawalStatus } from '../cash.enums';

const TAKA = /^(0|[1-9]\d{0,13})(\.\d{1,2})?$/;

// --- Requests ---

/** The fields sent with the proof's files (multipart form). */
export class SubmitPayInDto extends SubmitProofDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'The exchange account paid into: one holding traders’ balances',
  })
  @IsUUID()
  paymentAccountId: string;
}

export class RecordPayInDto {
  @ApiProperty({
    example: 'UCB TRX 8F3K2 99120',
    description: 'The reference on the bank statement; used once',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  statementReference: string;

  @ApiProperty({
    example: '50000',
    description: 'Taka seen on the bank statement: what will be credited',
  })
  @Matches(TAKA, { message: 'amount must be taka, e.g. "50000" or "50000.50"' })
  amount: string;
}

export class ListPayInsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: PayInStatus, enumName: 'PayInStatus' })
  @IsOptional()
  @IsEnum(PayInStatus)
  status?: PayInStatus;

  @ApiPropertyOptional({
    description:
      'The trader (a mobile number, an NID or whole words of their name) or an amount in taka',
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;
}

export class RequestWithdrawalDto {
  @ApiProperty({
    example: '10000',
    description: 'Taka to take out, at most the available balance',
  })
  @Matches(TAKA, { message: 'amount must be taka, e.g. "10000" or "10000.50"' })
  amount: string;
}

export class PayWithdrawalDto {
  @ApiProperty({
    example: 'UCB TRX 8F3K2 99120',
    description: 'The reference of the transfer to the trader; used once',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  paymentReference: string;
}

export class ListWithdrawalsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: WithdrawalStatus, enumName: 'WithdrawalStatus' })
  @IsOptional()
  @IsEnum(WithdrawalStatus)
  status?: WithdrawalStatus;

  @ApiPropertyOptional({
    description:
      'The trader (a mobile number, an NID or whole words of their name) or an amount in taka',
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;
}

export class AccountBalanceDto {
  @ApiProperty({ format: 'uuid', description: 'A balance account' })
  @IsUUID()
  paymentAccountId: string;

  @ApiProperty({
    example: '1250000',
    description: 'Taka in it now, as the bank shows it',
  })
  @Matches(TAKA, {
    message: 'balance must be taka, e.g. "1250000" or "1250000.50"',
  })
  balance: string;
}

export class RecordReconciliationDto {
  @ApiProperty({
    type: [AccountBalanceDto],
    description: 'One for each balance account in use',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => AccountBalanceDto)
  balances: AccountBalanceDto[];

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ListReconciliationsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ['matched', 'mismatch'] })
  @IsOptional()
  @IsIn(['matched', 'mismatch'])
  status?: 'matched' | 'mismatch';

  @ApiPropertyOptional({
    description: 'A day (YYYY-MM-DD) or words from the note',
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;
}

// --- Responses ---

class PayInFileDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'image/jpeg' })
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ example: '/api/pay-ins/files/…' })
  url: string;
}

export class PayInDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: PersonRefDto })
  trader: PersonRefDto;

  @ApiProperty({ type: PaymentAccountDto })
  paymentAccount: PaymentAccountDto;

  @ApiProperty({ example: '50000.00', description: 'Taka, as the trader says' })
  amount: string;

  @ApiProperty()
  transferredOn: string;

  @ApiProperty({ enum: PaymentMethod, enumName: 'PaymentMethod' })
  method: PaymentMethod;

  @ApiPropertyOptional({ nullable: true, type: String })
  bankName: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  branchName: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  districtName: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  reference: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  note: string | null;

  @ApiProperty({ type: [PayInFileDto] })
  files: PayInFileDto[];

  @ApiProperty({ enum: PayInStatus, enumName: 'PayInStatus' })
  status: PayInStatus;

  @ApiProperty()
  submittedAt: Date;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '50000.00',
    description: 'Taka found on the statement: credited once approved',
  })
  creditedAmount: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'The bank statement’s reference (Accounts and auditors only)',
  })
  statementReference: string | null;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  recordedBy: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  recordedAt: Date | null;

  @ApiPropertyOptional({
    type: PersonRefDto,
    nullable: true,
    description: 'Who approved or rejected it',
  })
  decidedBy: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  decidedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  rejectionReason: string | null;
}

export class BalanceDto {
  @ApiProperty({
    example: '12500.00',
    description: 'Taka to spend or take out',
  })
  available: string;

  @ApiProperty({
    example: '3000.00',
    description: 'Taka asked to be taken out, not yet paid',
  })
  locked: string;

  @ApiProperty({
    example: '5000.00',
    description:
      'Taka paid in and waiting for Accounts (not in the balance yet)',
  })
  awaiting: string;
}

class PayeeAccountDto {
  @ApiProperty()
  holderName: string;

  @ApiProperty()
  bankName: string;

  @ApiProperty()
  branchName: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  districtName: string | null;

  @ApiProperty({ example: '245264485' })
  routingNumber: string;

  @ApiProperty({
    example: '1042112000000463',
    description:
      'In full for the trader and Accounts; others see the last four digits',
  })
  accountNumber: string;
}

export class WithdrawalDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: PersonRefDto })
  trader: PersonRefDto;

  @ApiProperty({ example: '10000.00' })
  amount: string;

  @ApiProperty({
    type: PayeeAccountDto,
    description: 'The verified account when asked: where the money goes',
  })
  account: PayeeAccountDto;

  @ApiProperty({ enum: WithdrawalStatus, enumName: 'WithdrawalStatus' })
  status: WithdrawalStatus;

  @ApiProperty()
  requestedAt: Date;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'The payment’s reference (the office and the trader)',
  })
  paymentReference: string | null;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  paidBy: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  paidAt: Date | null;

  @ApiPropertyOptional({
    type: PersonRefDto,
    nullable: true,
    description: 'Who confirmed or refused it, or the trader who cancelled it',
  })
  decidedBy: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  decidedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  refusalReason: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Why a payout was sent back to be paid again',
  })
  returnReason: string | null;
}

class ReconciliationLineDto {
  @ApiProperty({ type: PaymentAccountDto })
  paymentAccount: PaymentAccountDto;

  @ApiProperty({ example: '1250000.00' })
  balance: string;
}

export class ReconciliationDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: '2026-12-03' })
  day: string;

  @ApiProperty({
    example: '1250000.00',
    description: 'In the bank: the accounts added up',
  })
  bankTotal: string;

  @ApiProperty({
    example: '1240000.00',
    description: 'Every trader’s balance on the ledger, added up',
  })
  ledgerTotal: string;

  @ApiProperty({
    example: '20000.00',
    description:
      'Pay-ins recorded but not yet approved: in the bank, not yet in balances',
  })
  pendingPayIns: string;

  @ApiProperty({
    example: '10000.00',
    description:
      'Payouts paid but not yet confirmed: gone from the bank, still in balances',
  })
  unconfirmedPayouts: string;

  @ApiProperty({
    example: '0.00',
    description:
      'What is left unexplained: the bank total less what it should hold',
  })
  difference: string;

  @ApiProperty({ enum: ['matched', 'mismatch'] })
  status: 'matched' | 'mismatch';

  @ApiPropertyOptional({ nullable: true, type: String })
  note: string | null;

  @ApiProperty({ type: PersonRefDto })
  recordedBy: PersonRefDto;

  @ApiProperty()
  recordedAt: Date;

  @ApiProperty({ type: [ReconciliationLineDto] })
  lines: ReconciliationLineDto[];
}

// --- The trader's statement ---

/** How a balance moved; phase 5's order locks and trades add more. */
export enum StatementKind {
  PAY_IN = 'pay-in',
  WITHDRAWAL_REQUESTED = 'withdrawal-requested',
  WITHDRAWAL_CANCELLED = 'withdrawal-cancelled',
  WITHDRAWAL_REFUSED = 'withdrawal-refused',
  PAYOUT_CONFIRMED = 'payout-confirmed',
  /** Held for a buy order: its total and the buyer's fee. */
  ORDER_HELD = 'order-held',
  /** Released from a buy order: cancelled, ended, stopped, or not needed. */
  ORDER_RELEASED = 'order-released',
  /** Paid for a trade, out of what an order held and any more from available. */
  TRADE_PAID = 'trade-paid',
  /** Credited for a sale, less the seller's fee. */
  TRADE_CREDITED = 'trade-credited',
}

export class StatementQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'An amount in taka, e.g. "5000" or "5,000.50"',
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;
}

export class StatementEntryDto {
  @ApiProperty({ enum: StatementKind, enumName: 'StatementKind' })
  kind: StatementKind;

  @ApiProperty({ description: 'When the ledger recorded it' })
  at: Date;

  @ApiProperty({ enum: ['pay-in', 'withdrawal', 'order', 'trade'] })
  recordType: 'pay-in' | 'withdrawal' | 'order' | 'trade';

  @ApiProperty({
    description: "The record's id: a uuid, or a trade's number",
  })
  recordId: string;

  @ApiProperty({ example: '5000.00', description: 'Taka moved' })
  amount: string;

  @ApiProperty({
    example: '-5000.00',
    description: 'Change to the available balance, signed',
  })
  available: string;

  @ApiProperty({
    example: '5000.00',
    description: 'Change to the amount set aside, signed',
  })
  locked: string;

  @ApiProperty({ example: '45000.00', description: 'Available after it' })
  availableAfter: string;

  @ApiProperty({ example: '5000.00', description: 'Set aside after it' })
  lockedAfter: string;

  @ApiProperty({ description: 'The ledger transaction' })
  txHash: string;
}
