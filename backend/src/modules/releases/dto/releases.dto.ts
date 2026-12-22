import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { PersonRefDto } from '../../../common/dto/refs.dto';
import { ReleaseStatus } from '../releases.enums';
import { MIN_UNIT_KG } from '../../warehouse/entities/lot-unit.entity';

/** One receipt holds at most this much (a hundred 1-tonne lots), so no request is larger. */
const MAX_KG = 100_000_000;

const Text = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.normalize('NFC').trim().replace(/\s+/g, ' ') || null
      : value,
  );

// --- Requests ---

export class CollectorDto {
  @ApiProperty({ example: 'Abdul Karim', maxLength: 200 })
  @Text()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name: string;

  @ApiProperty({
    example: '01712345678',
    description: 'Their mobile number: the gate code goes to it by SMS',
  })
  @IsString()
  @MaxLength(32)
  phone: string;
}

export class RequestReleaseDto {
  @ApiProperty({ example: '0x…', description: 'The receipt to collect from' })
  @Matches(/^0x[0-9a-fA-F]{64}$/)
  receiptId: string;

  @ApiProperty({
    example: 2000,
    description:
      'Kilograms, whole units of the receipt (its unitKg), out of what is not held for sell orders',
  })
  @Type(() => Number)
  @IsInt()
  @Min(MIN_UNIT_KG)
  @Max(MAX_KG)
  quantity: number;

  @ApiPropertyOptional({
    type: CollectorDto,
    nullable: true,
    description:
      'Someone else who will collect; leave out when the holder collects',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CollectorDto)
  collector?: CollectorDto | null;
}

export class HandOverDto {
  @ApiProperty({
    example: 2000,
    description:
      'Kilograms handed over: whole units of the receipt, at most what was asked for',
  })
  @Type(() => Number)
  @IsInt()
  @Min(MIN_UNIT_KG)
  @Max(MAX_KG)
  quantity: number;

  @ApiProperty({
    example: '6-digit code from the collector',
    description: 'The gate code the collector was sent',
  })
  @IsString()
  @Matches(/^\d{6}$/)
  code: string;

  @ApiProperty({
    example: 'Truck DHAKA-METRO-TA-11-2345, 20 bags, weighbridge slip 4471',
    minLength: 3,
    maxLength: 500,
  })
  @Text()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  notes: string;
}

export class DisputeReleaseDto {
  @ApiProperty({
    example: 'The collector says 3 bags are short',
    minLength: 3,
    maxLength: 500,
  })
  @Text()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

export class ResolveReleaseDto {
  @ApiProperty({
    example: 1800,
    description:
      'Kilograms that left the warehouse (whole units of the receipt, at most what was asked for); 0 for none: the request is cancelled',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_KG)
  quantity: number;

  @ApiProperty({
    example: 'Weighed again with both present: 1,800 kg left',
    minLength: 3,
    maxLength: 500,
  })
  @Text()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

/** `open` lists requested, handed over and disputed together. */
export const RELEASE_LIST_STATUSES = [
  'open',
  ReleaseStatus.REQUESTED,
  ReleaseStatus.HANDED_OVER,
  ReleaseStatus.DISPUTED,
  ReleaseStatus.CLOSED,
  ReleaseStatus.CANCELLED,
] as const;
export type ReleaseListStatus = (typeof RELEASE_LIST_STATUSES)[number];

export class ListReleasesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: RELEASE_LIST_STATUSES,
    description: 'open: requested, handed over and disputed',
  })
  @IsOptional()
  @IsIn(RELEASE_LIST_STATUSES)
  status?: ReleaseListStatus;

  @ApiPropertyOptional({
    description:
      "A receipt number (WR-…), or a product's code or whole words of its name; for the office and operators, also the holder",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

// --- Answers ---

class ReleaseReceiptDto {
  @ApiProperty({ example: '0x…' })
  id: string;

  @ApiProperty({ description: 'Kilograms the receipt holds now' })
  quantity: number;

  @ApiProperty({
    example: 75,
    description: 'Kilograms in one of its units: collected in whole units',
  })
  unitKg: number;

  @ApiProperty({ example: '2027-04-12' })
  expiresOn: string;
}

class ReleaseProductDto {
  @ApiProperty({ example: 'MAIZE-BOG' })
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  nameBn: string;
}

class ReleaseSiteDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class CollectorViewDto {
  @ApiProperty()
  name: string;

  @ApiProperty({ example: '+8801712345678' })
  phone: string;
}

export class ReleaseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: ReleaseReceiptDto })
  receipt: ReleaseReceiptDto;

  @ApiPropertyOptional({ type: ReleaseProductDto, nullable: true })
  product: ReleaseProductDto | null;

  @ApiProperty({ type: ReleaseSiteDto })
  site: ReleaseSiteDto;

  @ApiPropertyOptional({
    type: PersonRefDto,
    nullable: true,
    description: 'The holder: for the holder, the office and the site',
  })
  holder: PersonRefDto | null;

  @ApiPropertyOptional({
    type: CollectorViewDto,
    nullable: true,
    description: 'Someone the holder named; null when the holder collects',
  })
  collector: CollectorViewDto | null;

  @ApiProperty({ description: 'Kilograms asked for' })
  quantity: number;

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    description:
      'Kilograms the operator recorded; once closed, what left the receipt',
  })
  handedOver: number | null;

  @ApiProperty({ enum: ReleaseStatus })
  status: ReleaseStatus;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '482913',
    description: 'The gate code: for the holder only, while open',
  })
  code: string | null;

  @ApiProperty({
    description:
      'Too many wrong codes were entered: the holder must send a new one',
  })
  codeLocked: boolean;

  @ApiProperty({ description: 'When the code was last sent' })
  codeSentAt: Date;

  @ApiPropertyOptional({ nullable: true, type: String })
  handoverNotes: string | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  handedOverAt: Date | null;

  @ApiPropertyOptional({
    type: PersonRefDto,
    nullable: true,
    description: 'The operator who handed it over: for the office and the site',
  })
  operator: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  disputeReason: string | null;

  @ApiPropertyOptional({
    nullable: true,
    enum: ['holder', 'operator'],
    description: 'Who raised the dispute',
  })
  disputedBy: 'holder' | 'operator' | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  disputedAt: Date | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: "The admin's reason when settling a dispute",
  })
  resolutionReason: string | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  requestedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  closedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  txHash: string | null;

  @ApiProperty()
  createdAt: Date;
}
