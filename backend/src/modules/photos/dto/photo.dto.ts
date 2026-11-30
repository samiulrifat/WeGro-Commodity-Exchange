import { ApiProperty } from '@nestjs/swagger';

export class PhotoDto {
  @ApiProperty({ format: 'uuid', description: 'Use as a photoId in a form' })
  id: string;

  @ApiProperty({ example: 'image/jpeg' })
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty()
  photoHash: string;
}
