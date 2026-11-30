import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ProduceCategory, UnitKind } from '../catalog.enums';

class EntryDto {
  @ApiProperty({ example: 'MAIZE' })
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  nameBn: string;

  @ApiProperty()
  active: boolean;

  @ApiProperty()
  sortOrder: number;
}

export class UnitDto extends EntryDto {
  @ApiProperty({ enum: UnitKind })
  kind: UnitKind;

  @ApiProperty({ example: 'kg' })
  symbol: string;

  @ApiProperty({ example: 'কেজি' })
  symbolBn: string;
}

export class ProduceTypeDto extends EntryDto {
  @ApiProperty({ enum: ProduceCategory })
  category: ProduceCategory;

  @ApiProperty({ example: 'KG' })
  unitCode: string;

  @ApiPropertyOptional({ nullable: true, type: Number })
  typicalDurationMonths: number | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  description: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  descriptionBn: string | null;
}

export class DistrictDto {
  @ApiProperty({ example: 'BOGURA' })
  code: string;

  @ApiProperty({ example: 'Bogura' })
  name: string;

  @ApiProperty({ example: 'Rajshahi' })
  division: string;
}

/** Everything the app's dropdowns need, in one response. */
export class CatalogDto {
  @ApiProperty({
    description: 'Changes whenever any entry changes; also sent as the ETag',
  })
  version: string;

  @ApiProperty({ type: [UnitDto] })
  units: UnitDto[];

  @ApiProperty({ type: [ProduceTypeDto] })
  produceTypes: ProduceTypeDto[];

  @ApiProperty({ type: [DistrictDto] })
  districts: DistrictDto[];
}
