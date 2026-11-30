import { BadRequestException } from '@nestjs/common';
import { PhotosController } from './photos.controller';

describe('PhotosController', () => {
  const actor = { id: 'u1' } as never;
  const store = jest.fn(() =>
    Promise.resolve({
      id: 'p1',
      sha256: 'ab'.repeat(32),
      mimeType: 'image/jpeg',
      sizeBytes: 12,
    }),
  );
  const controller = new PhotosController({ store } as never);

  it('stores the uploaded file and returns its id and ledger fingerprint', async () => {
    const file = { buffer: Buffer.from('x') } as Express.Multer.File;
    await expect(controller.upload(actor, file)).resolves.toEqual({
      id: 'p1',
      mimeType: 'image/jpeg',
      sizeBytes: 12,
      photoHash: `0x${'ab'.repeat(32)}`,
    });
    expect(store).toHaveBeenCalledWith(file.buffer, 'u1');
  });

  it('asks for the file when none was sent', async () => {
    await expect(controller.upload(actor, undefined)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
