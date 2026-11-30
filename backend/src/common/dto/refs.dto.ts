import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** A catalog or reference entry: its code and names. */
export class NamedCodeDto {
  @ApiProperty({ example: 'MAIZE' })
  code: string;

  @ApiProperty({ example: 'Maize' })
  name: string;

  @ApiPropertyOptional({ example: 'ভুট্টা' })
  nameBn?: string;
}

/** A produce with the unit it is counted in. */
export class ProduceRefDto extends NamedCodeDto {
  @ApiProperty({ example: 'kg' })
  unit: string;

  @ApiProperty({ example: 'কেজি' })
  unitBn: string;
}

/** A person, by id and name. */
export class PersonRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  fullName: string;
}
