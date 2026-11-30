import {
  BadRequestException,
  Controller,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ErrorCode } from '../../common/errors/error-code';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { Role } from '../users/roles';
import { PhotoDto } from './dto/photo.dto';
import { MAX_PHOTO_BYTES, photoHash, PhotosService } from './photos.service';

/** Photo uploads for listings, deliveries and payment proofs. */
@ApiTags('Photos')
@ApiBearerAuth()
@Controller()
export class PhotosController {
  constructor(private readonly photos: PhotosService) {}

  @Post('photos')
  @Roles(Role.BUYER, Role.WAREHOUSE, Role.ACCOUNTS, Role.SELLER)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({
    type: PhotoDto,
    description:
      'JPEG, PNG or WebP up to 10 MB; metadata removed. The same photo twice gives the same id.',
  })
  async upload(
    @CurrentUser() actor: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<PhotoDto> {
    if (!file)
      throw new BadRequestException({
        message: 'Send the photo as the "file" field',
        code: ErrorCode.PHOTO_FIELD_MISSING,
      });
    const photo = await this.photos.store(file.buffer, actor.id);
    return {
      id: photo.id,
      mimeType: photo.mimeType,
      sizeBytes: photo.sizeBytes,
      photoHash: photoHash(photo.sha256),
    };
  }
}
