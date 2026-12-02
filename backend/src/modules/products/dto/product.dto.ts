import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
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
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { CODE_PATTERN } from '../../catalog/catalog.enums';
import { ProductStatus, QualityMeasure } from '../product.enums';

const TAKA = /^(0|[1-9]\d{0,13})(\.\d{1,2})?$/;
const DECIMAL = /^(0|[1-9]\d{0,5})(\.\d{1,3})?$/;
const MAX_QTY = 1_000_000_000_000;

// --- Requests ---

export class QualityLimitDto {
  @ApiProperty({ enum: QualityMeasure, enumName: 'QualityMeasure' })
  @IsEnum(QualityMeasure)
  measure: QualityMeasure;

  @ApiProperty({
    example: '14.0',
    description:
      'The most a deposit may have, in the measure’s unit (% or ppb)',
  })
  @IsString()
  @Matches(DECIMAL, {
    message: '$property must be a number as text, e.g. "14.0"',
  })
  max: string;
}

/** The terms that may change: each change is a new version on the ledger. */
class TermsFieldsDto {
  @ApiPropertyOptional({ example: 'Paddy BRRI-28, Bogura' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional({ example: 'ধান ব্রি-২৮, বগুড়া' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  nameBn?: string;

  @ApiPropertyOptional({
    example: 1000,
    description: 'Always 1,000 kg: one warehouse lot',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_QTY)
  lotSize?: number;

  @ApiPropertyOptional({
    example: 'KG',
    description: 'The unit prices are quoted in',
  })
  @IsOptional()
  @Matches(CODE_PATTERN)
  priceUnitCode?: string;

  @ApiPropertyOptional({
    example: 1,
    description: 'How many crop units the price unit is (a kg of a kg crop: 1)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_QTY)
  priceUnitSize?: number;

  @ApiPropertyOptional({
    example: '0.10',
    description: 'Smallest price step, in taka',
  })
  @IsOptional()
  @Matches(TAKA, { message: '$property must be taka as a string, e.g. "0.10"' })
  tick?: string;

  @ApiPropertyOptional({
    example: '10',
    description:
      'Daily price limit, % of the previous day’s close (0.01 to 100)',
  })
  @IsOptional()
  @Matches(DECIMAL, {
    message: '$property must be a number as text, e.g. "10"',
  })
  priceLimitPercent?: string;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;
}

export class CreateProductDto {
  @ApiProperty({ example: 'PADDY-BRRI28-BOG' })
  @Matches(CODE_PATTERN, {
    message: '$property must be 1-31 capital letters, digits, - or _',
  })
  code: string;

  @ApiProperty({ example: 'Paddy BRRI-28, Bogura' })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name: string;

  @ApiProperty({ example: 'ধান ব্রি-২৮, বগুড়া' })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  nameBn: string;

  @ApiProperty({ example: 'PADDY', description: 'A storable crop or spice' })
  @Matches(CODE_PATTERN)
  produceCode: string;

  @ApiPropertyOptional({ example: 'BRRI-28' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  variety?: string;

  @ApiPropertyOptional({ example: 'ব্রি-২৮' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  varietyBn?: string;

  @ApiProperty({
    type: [QualityLimitDto],
    description: 'At most one per measure',
  })
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => QualityLimitDto)
  qualityLimits: QualityLimitDto[];

  @ApiPropertyOptional({
    example: 1000,
    description: 'Always 1,000 kg: one warehouse lot (the default)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_QTY)
  lotSize?: number;

  @ApiProperty({ example: 'KG' })
  @Matches(CODE_PATTERN)
  priceUnitCode: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_QTY)
  priceUnitSize: number;

  @ApiProperty({ example: '0.10' })
  @Matches(TAKA, { message: '$property must be taka as a string, e.g. "0.10"' })
  tick: string;

  @ApiProperty({ example: '10' })
  @Matches(DECIMAL, {
    message: '$property must be a number as text, e.g. "10"',
  })
  priceLimitPercent: string;

  @ApiProperty({
    format: 'uuid',
    description: 'The warehouse site, registered and open',
  })
  @IsUUID('4')
  siteId: string;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;
}

export class UpdateProductDto extends TermsFieldsDto {}

export class ListProductsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Words of the name, the variety, the crop or the site',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ example: 'PADDY' })
  @IsOptional()
  @Matches(CODE_PATTERN)
  produceCode?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  siteId?: string;

  @ApiPropertyOptional({ enum: ProductStatus, enumName: 'ProductStatus' })
  @IsOptional()
  @IsIn(Object.values(ProductStatus))
  status?: ProductStatus;
}

// --- Responses ---

class ProductSiteDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ example: 'BOGURA' })
  districtCode: string;
}

export class ProductDto {
  @ApiProperty()
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  nameBn: string;

  @ApiProperty()
  produceCode: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  variety: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  varietyBn: string | null;

  @ApiProperty({ type: [QualityLimitDto] })
  qualityLimits: QualityLimitDto[];

  @ApiProperty()
  lotSize: number;

  @ApiProperty()
  priceUnitCode: string;

  @ApiProperty()
  priceUnitSize: number;

  @ApiProperty({ example: '0.10' })
  tick: string;

  @ApiProperty({ example: '10.00' })
  priceLimitPercent: string;

  @ApiProperty({ type: ProductSiteDto })
  site: ProductSiteDto;

  @ApiProperty({ enum: ProductStatus, enumName: 'ProductStatus' })
  status: ProductStatus;

  @ApiProperty()
  sortOrder: number;

  @ApiProperty({
    enum: ['submitted', 'registered'],
    description: 'Registered once the ledger has it',
  })
  chainState: 'submitted' | 'registered';

  @ApiProperty({
    description:
      'The ledger’s latest version of the terms (0 until registered)',
  })
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

/** One version of the terms, as the ledger recorded it. */
export class ProductVersionDto {
  @ApiProperty()
  version: number;

  @ApiProperty()
  lotSize: number;

  @ApiProperty()
  priceUnitSize: number;

  @ApiProperty({ example: '0.10' })
  tick: string;

  @ApiProperty({ example: '10.00' })
  priceLimitPercent: string;

  @ApiProperty()
  active: boolean;

  @ApiProperty()
  setAt: Date;
}
