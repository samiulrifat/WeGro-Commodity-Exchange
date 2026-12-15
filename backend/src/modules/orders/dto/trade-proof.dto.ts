import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { NamedCodeDto, PersonRefDto } from '../../../common/dto/refs.dto';
import {
  ProofDecisionDto,
  ProofFileDto,
  SubmitProofDto,
} from '../../payment-proofs/dto/payment-proof.dto';
import {
  PaymentMethod,
  ProofStatus,
} from '../../payment-proofs/payment-proof.enums';
import { TradeStatus } from '../orders.enums';

/** A proof of a transfer for a trade: the fields sent with the files. */
export class SubmitTradeProofDto extends SubmitProofDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'The WeGro account paid into (one that takes buyers’ payments)',
  })
  @IsUUID()
  paymentAccountId: string;
}

/** The WeGro account a proof says the money went into. */
export class ProofAccountDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'SONALI BANK LTD.' })
  bankName: string;

  @ApiProperty({ example: '0123456789' })
  accountNumber: string;
}

/** A buyer's proof of payment for a trade, as the buyer and the office see it. */
export class TradeProofDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  tradeId: number;

  @ApiProperty({ type: NamedCodeDto })
  product: NamedCodeDto;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ type: PersonRefDto })
  buyer: PersonRefDto;

  @ApiProperty({ type: ProofAccountDto })
  paymentAccount: ProofAccountDto;

  @ApiProperty({ example: '10000.00' })
  amount: string;

  @ApiProperty({
    example: '17700.00',
    description: 'What the buyer pays in all',
  })
  tradeTotal: string;

  @ApiProperty({ enum: TradeStatus, enumName: 'TradeStatus' })
  tradeStatus: TradeStatus;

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

  @ApiPropertyOptional({ nullable: true, type: String, example: '200010074' })
  routingNumber: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'As the buyer typed it',
  })
  reference: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  note: string | null;

  @ApiProperty({ type: [ProofFileDto] })
  files: ProofFileDto[];

  @ApiProperty({ enum: ProofStatus, enumName: 'ProofStatus' })
  status: ProofStatus;

  @ApiProperty()
  submittedAt: Date;

  @ApiProperty({ type: ProofDecisionDto })
  decided: ProofDecisionDto;

  @ApiPropertyOptional({ nullable: true, type: String })
  rejectionReason: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'The statement reference Accounts verified (the office only)',
  })
  verifiedReference?: string | null;

  @ApiProperty({
    enum: ['none', 'due', 'refunded'],
    description: 'Accepted money for a trade that lapsed unpaid is refunded',
  })
  refund: 'none' | 'due' | 'refunded';

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'The office only',
  })
  refundReference?: string | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  refundedAt: Date | null;
}
