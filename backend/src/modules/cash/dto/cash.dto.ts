import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { PersonRefDto } from '../../../common/dto/refs.dto';
import { PaymentAccountDto } from '../../payment-accounts/dto/payment-account.dto';
import { SubmitProofDto } from '../../payment-proofs/dto/payment-proof.dto';
import { PaymentMethod } from '../../payment-proofs/payment-proof.enums';
import { SEARCH_MAX_LENGTH } from '../../users/person-search';
import { PayInStatus } from '../cash.enums';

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
      'The trader: a mobile number, an NID or whole words of their name',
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
