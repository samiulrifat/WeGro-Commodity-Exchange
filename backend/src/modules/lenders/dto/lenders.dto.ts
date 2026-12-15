import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { PersonRefDto } from '../../../common/dto/refs.dto';
import { LenderKind } from '../entities/lender.entity';

const Text = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.normalize('NFC').trim().replace(/\s+/g, ' ')
      : value,
  );

export class ListLendersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Words of the name, in either language' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class AddLenderDto {
  @ApiProperty({
    example: 200,
    description:
      'The bank’s code in the bank list (its routing numbers’ first three digits)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999)
  bankCode: number;

  @ApiProperty({ example: 'সোনালী ব্যাংক পিএলসি' })
  @Text()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  nameBn: string;
}

export class RenameLenderDto {
  @ApiProperty({ example: 'সোনালী ব্যাংক পিএলসি' })
  @Text()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  nameBn: string;
}

export class SetLenderActiveDto {
  @ApiProperty({
    description: 'Takes new loan applications; loans already made carry on',
  })
  @IsBoolean()
  active: boolean;
}

export class PlaceStaffDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Someone registered as lender staff',
  })
  @IsUUID()
  staffId: string;
}

export class LenderHoldingsDto {
  @ApiProperty({ description: 'Receipts the lender holds' })
  receipts: number;

  @ApiProperty({ description: 'Kilograms under them' })
  kg: number;
}

export class LenderDto {
  @ApiProperty({ format: 'uuid', description: 'Also its ledger account' })
  id: string;

  @ApiProperty({ enum: LenderKind, enumName: 'LenderKind' })
  kind: LenderKind;

  @ApiPropertyOptional({ nullable: true, type: Number })
  bankCode: number | null;

  @ApiProperty({ example: 'SONALI BANK PLC' })
  name: string;

  @ApiProperty({ example: 'সোনালী ব্যাংক পিএলসি' })
  nameBn: string;

  @ApiProperty({ description: 'Takes new loan applications' })
  active: boolean;

  @ApiProperty({ description: 'Confirmed on the ledger' })
  onLedger: boolean;

  @ApiProperty({ type: LenderHoldingsDto })
  holdings: LenderHoldingsDto;

  @ApiProperty({
    type: [PersonRefDto],
    description: 'Its staff; WeGro has none (Accounts acts for it)',
  })
  staff: PersonRefDto[];
}
