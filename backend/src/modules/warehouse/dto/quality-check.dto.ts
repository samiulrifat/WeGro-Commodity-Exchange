import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { ProduceRefDto } from '../../../common/dto/refs.dto';
import { CODE_PATTERN } from '../../catalog/catalog.enums';
import { MAX_UNIT_KG, MIN_UNIT_KG } from '../entities/lot-unit.entity';
import { QcStatus } from '../entities/quality-check.entity';
import {
  NamedDto,
  ProductRefDto,
  QualityReadingDto,
  ReadingViewDto,
} from './warehouse.dto';

const Text = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.normalize('NFC').trim().replace(/\s+/g, ' ') || null
      : value,
  );

// --- Requests ---

/** An inspector checks crop a seller brought and issues a QC for it. */
export class IssueQualityCheckDto {
  @ApiProperty({
    format: 'uuid',
    description: 'A site you inspect at, where the crop will be stored',
  })
  @IsUUID('4')
  siteId: string;

  @ApiProperty({
    format: 'uuid',
    description: 'The verified seller who brought the crop',
  })
  @IsUUID('4')
  sellerId: string;

  @ApiProperty({
    example: 'MAIZE-BOG',
    description: 'The standard product the crop meets, kept at that site',
  })
  @Matches(CODE_PATTERN, { message: '$property must be a catalog code' })
  productCode: string;

  @ApiPropertyOptional({
    example: 'MAIZE',
    description: 'The product’s crop; when given, it must be that crop',
  })
  @IsOptional()
  @Matches(CODE_PATTERN, { message: '$property must be a catalog code' })
  produceCode?: string;

  @ApiProperty({
    example: 5250,
    description:
      'Kilograms taken in: a whole number of units of unitKg (any extra goes back to the seller)',
  })
  @IsInt()
  @Min(1)
  @Max(1_000_000_000_000)
  quantity: number;

  @ApiProperty({
    example: 75,
    minimum: MIN_UNIT_KG,
    maximum: MAX_UNIT_KG,
    description:
      'Kilograms of this crop one warehouse unit (a fixed floor space) holds, as the inspector decides. The receipt is sold, collected and settled in whole units of it.',
  })
  @IsInt()
  @Min(MIN_UNIT_KG)
  @Max(MAX_UNIT_KG)
  unitKg: number;

  @ApiProperty({
    type: [QualityReadingDto],
    description: 'One reading for each of the product’s quality limits',
  })
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => QualityReadingDto)
  readings: QualityReadingDto[];

  @ApiProperty({ example: '2026-10-12', description: 'Day of the check' })
  @IsDateString({ strict: true })
  checkedOn: string;

  @ApiPropertyOptional({ example: 100, type: Number })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  bagCount?: number | null;

  @ApiPropertyOptional({
    example: '13.5',
    description: 'Moisture %, one decimal place',
    oneOf: [{ type: 'string' }, { type: 'number' }],
  })
  @IsOptional()
  moisturePercent?: string | number | null;

  @ApiPropertyOptional({ maxLength: 1000, type: String })
  @IsOptional()
  @Text()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

export class ListQualityChecksQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: QcStatus, enumName: 'QcStatus' })
  @IsOptional()
  @IsEnum(QcStatus)
  status?: QcStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  siteId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only this seller’s (an operator finding the QC they bring)',
  })
  @IsOptional()
  @IsUUID()
  sellerId?: string;

  @ApiPropertyOptional({
    description:
      'The seller: a mobile number, an NID or whole words of their name; or the QC number',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

// --- Responses ---

export class QualityCheckDto {
  @ApiProperty({ example: '0x…', description: 'Ledger id' })
  id: string;

  @ApiProperty({ type: NamedDto })
  site: { id: string; name: string };

  @ApiProperty({ type: NamedDto, description: 'The seller who brought it' })
  seller: { id: string; name: string };

  @ApiProperty({ type: ProduceRefDto })
  produce: { code: string; name: string; unit: string; unitBn: string };

  @ApiProperty({ type: ProductRefDto })
  product: { code: string; name: string; nameBn: string };

  @ApiProperty({ description: 'Kilograms weighed' })
  quantity: number;

  @ApiProperty({ description: 'Kilograms one warehouse unit holds' })
  unitKg: number;

  @ApiProperty({ description: 'Warehouse units it takes: quantity ÷ unitKg' })
  units: number;

  @ApiProperty({ type: [ReadingViewDto] })
  readings: ReadingViewDto[];

  @ApiPropertyOptional({ nullable: true, type: Number })
  bagCount: number | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '13.5' })
  moisturePercent: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  notes: string | null;

  @ApiProperty({ example: '2026-10-12' })
  checkedOn: string;

  @ApiProperty({
    example: '2026-10-19',
    description: 'Last day it can be taken in',
  })
  validUntil: string;

  @ApiProperty({
    description: 'Issued, but past its last day: it can no longer be used',
  })
  expired: boolean;

  @ApiProperty({ type: NamedDto, description: 'The inspector who issued it' })
  inspector: { id: string; name: string };

  @ApiProperty({ enum: QcStatus, enumName: 'QcStatus' })
  status: QcStatus;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'The receipt it was taken in under',
  })
  receiptId: string | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  issuedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  usedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  withdrawnAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  withdrawalReason: string | null;

  @ApiProperty()
  detailsHash: string;
}
