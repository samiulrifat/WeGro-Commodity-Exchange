import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { CODE_PATTERN, ProduceCategory, UnitKind } from '../catalog.enums';

/** Trimmed, NFC-normalised text with inner whitespace collapsed. */
const Text = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.normalize('NFC').trim().replace(/\s+/g, ' ')
      : value,
  );

const CodeField = () =>
  Matches(CODE_PATTERN, {
    message: '$property must be 1-31 characters of A-Z, 0-9, _ or -',
  });

class CreateEntryDto {
  @ApiProperty({
    example: 'MAIZE',
    description: 'Written to the ledger; cannot be changed later',
  })
  @IsString()
  @CodeField()
  code: string;

  @ApiProperty({ example: 'Maize' })
  @Text()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name: string;

  @ApiProperty({ example: 'ভুট্টা' })
  @Text()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  nameBn: string;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  sortOrder?: number;
}

/** Omitted fields stay as they are. Codes and the fields marked fixed cannot change. */
class UpdateEntryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Text()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Text()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  nameBn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  sortOrder?: number;

  @ApiPropertyOptional({
    description: 'false hides it from dropdowns; it can never be deleted',
  })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

// --- Units ---

export class CreateUnitDto extends CreateEntryDto {
  @ApiProperty({ enum: UnitKind, description: 'Fixed once created' })
  @IsEnum(UnitKind)
  kind: UnitKind;

  @ApiProperty({ example: 'kg' })
  @Text()
  @IsString()
  @MinLength(1)
  @MaxLength(12)
  symbol: string;

  @ApiProperty({ example: 'কেজি' })
  @Text()
  @IsString()
  @MinLength(1)
  @MaxLength(12)
  symbolBn: string;
}

export class UpdateUnitDto extends UpdateEntryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Text()
  @IsString()
  @MinLength(1)
  @MaxLength(12)
  symbol?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Text()
  @IsString()
  @MinLength(1)
  @MaxLength(12)
  symbolBn?: string;
}

// --- Produce ---

export class CreateProduceTypeDto extends CreateEntryDto {
  @ApiProperty({ enum: ProduceCategory, description: 'Fixed once created' })
  @IsEnum(ProduceCategory)
  category: ProduceCategory;

  @ApiProperty({ example: 'KG', description: 'Fixed once created' })
  @IsString()
  @CodeField()
  unitCode: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 60, type: Number })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  typicalDurationMonths?: number | null;

  @ApiPropertyOptional({ maxLength: 500, type: String })
  @IsOptional()
  @Text()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({ maxLength: 500, type: String })
  @IsOptional()
  @Text()
  @IsString()
  @MaxLength(500)
  descriptionBn?: string | null;
}

export class UpdateProduceTypeDto extends UpdateEntryDto {
  @ApiPropertyOptional({
    nullable: true,
    minimum: 1,
    maximum: 60,
    type: Number,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  typicalDurationMonths?: number | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @Text()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @Text()
  @IsString()
  @MaxLength(500)
  descriptionBn?: string | null;
}

// --- Inputs ---

export class CatalogQueryDto {
  @ApiPropertyOptional({ description: 'Include deactivated entries' })
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  includeInactive?: boolean;
}
