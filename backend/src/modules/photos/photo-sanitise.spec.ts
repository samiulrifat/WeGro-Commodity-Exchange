import {
  detectType,
  MalformedImageError,
  stripMetadata,
} from './photo-sanitise';

// --- Tiny hand-built images ---

const seg = (marker: number, payload: string) => {
  const body = Buffer.from(payload, 'latin1');
  const head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = marker;
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};
const SCAN = Buffer.from([
  0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22, 0xff, 0x00, 0x33, 0xff, 0xd9,
]);
const jpeg = (...segments: Buffer[]) =>
  Buffer.concat([Buffer.from([0xff, 0xd8]), ...segments, SCAN]);

const chunk = (type: string, data: string) => {
  const body = Buffer.from(data, 'latin1');
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, 'latin1');
  body.copy(out, 8);
  return out; // CRC left zero: not checked by the stripper
};
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const riffChunk = (type: string, data: Buffer) => {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([
    head,
    data,
    data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0),
  ]);
};
const webp = (...chunks: Buffer[]) => {
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + body.length, 4);
  header.write('WEBP', 8, 'ascii');
  return Buffer.concat([header, body]);
};

describe('photo type detection', () => {
  it('recognises JPEG, PNG and WebP by content only', () => {
    expect(detectType(jpeg())).toBe('image/jpeg');
    expect(detectType(Buffer.concat([PNG_SIG, chunk('IEND', '')]))).toBe(
      'image/png',
    );
    expect(detectType(webp(riffChunk('VP8 ', Buffer.from('xx'))))).toBe(
      'image/webp',
    );
    expect(detectType(Buffer.from('GIF89a...'))).toBeNull();
    expect(detectType(Buffer.from('<svg/>'))).toBeNull();
    expect(detectType(Buffer.alloc(0))).toBeNull();
  });
});

describe('stripMetadata', () => {
  it('drops Exif, XMP, IPTC and comments from a JPEG, keeping everything else verbatim', () => {
    const jfif = seg(0xe0, 'JFIF\0');
    const icc = seg(0xe2, 'ICC_PROFILE\0colour');
    const quant = seg(0xdb, 'tables');
    const input = jpeg(
      jfif,
      seg(0xe1, 'Exif\0\0GPS 23.81N 90.41E'),
      icc,
      seg(0xed, 'Photoshop 3.0 IPTC'),
      seg(0xfe, 'phone model'),
      quant,
    );
    const out = stripMetadata(input, 'image/jpeg');
    expect(out).toEqual(jpeg(jfif, icc, quant));
    expect(out.toString('latin1')).not.toMatch(/GPS|IPTC|phone/);
    expect(out.subarray(out.length - SCAN.length)).toEqual(SCAN);
  });

  it('drops text, time and Exif chunks from a PNG', () => {
    const ihdr = chunk('IHDR', 'header');
    const idat = chunk('IDAT', 'pixels');
    const input = Buffer.concat([
      PNG_SIG,
      ihdr,
      chunk('tEXt', 'Author\0someone'),
      chunk('eXIf', 'gps'),
      idat,
      chunk('tIME', 'when'),
      chunk('IEND', ''),
    ]);
    expect(stripMetadata(input, 'image/png')).toEqual(
      Buffer.concat([PNG_SIG, ihdr, idat, chunk('IEND', '')]),
    );
  });

  it('drops EXIF and XMP chunks from a WebP, clears their flags and fixes the size', () => {
    const vp8x = Buffer.alloc(10);
    vp8x[0] = 0x08 | 0x04 | 0x10; // EXIF, XMP and alpha flags
    const image = riffChunk('VP8 ', Buffer.from('frame'));
    const input = webp(
      riffChunk('VP8X', vp8x),
      image,
      riffChunk('EXIF', Buffer.from('gps')),
      riffChunk('XMP ', Buffer.from('xml')),
    );
    const out = stripMetadata(input, 'image/webp');
    const clearedFlags = Buffer.from(vp8x);
    clearedFlags[0] = 0x10; // alpha only
    expect(out).toEqual(webp(riffChunk('VP8X', clearedFlags), image));
    expect(out.readUInt32LE(4)).toBe(out.length - 8);
  });

  it('refuses broken files instead of guessing', () => {
    expect(() =>
      stripMetadata(Buffer.from([0xff, 0xd8, 0x00]), 'image/jpeg'),
    ).toThrow(MalformedImageError);
    expect(() =>
      stripMetadata(
        Buffer.concat([
          Buffer.from([0xff, 0xd8]),
          seg(0xe0, 'x').subarray(0, 5),
        ]),
        'image/jpeg',
      ),
    ).toThrow(MalformedImageError);
    expect(() =>
      stripMetadata(Buffer.concat([PNG_SIG, chunk('IHDR', 'h')]), 'image/png'),
    ).toThrow(MalformedImageError);
  });

  it('refuses images with no picture in them', () => {
    // A JPEG that ends before any image data.
    expect(() =>
      stripMetadata(
        Buffer.concat([
          Buffer.from([0xff, 0xd8]),
          seg(0xe0, 'JFIF\0'),
          Buffer.from([0xff, 0xd9]),
        ]),
        'image/jpeg',
      ),
    ).toThrow('JPEG ended without image data');
    // A PNG that ends with no image data chunk.
    expect(() =>
      stripMetadata(
        Buffer.concat([PNG_SIG, chunk('IHDR', 'header'), chunk('IEND', '')]),
        'image/png',
      ),
    ).toThrow('PNG ended without image data');
    // A WebP with only its extended header.
    expect(() =>
      stripMetadata(webp(riffChunk('VP8X', Buffer.alloc(10))), 'image/webp'),
    ).toThrow('WebP has no image data');
  });

  it('refuses a JPEG segment cut off before its length', () => {
    expect(() =>
      stripMetadata(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]), 'image/jpeg'),
    ).toThrow('Truncated JPEG segment');
  });

  it('refuses a PNG chunk that runs past the end of the file', () => {
    const long = chunk('IDAT', 'pixels');
    long.writeUInt32BE(1000, 0);
    expect(() =>
      stripMetadata(Buffer.concat([PNG_SIG, long]), 'image/png'),
    ).toThrow('Bad PNG chunk length');
    expect(() =>
      stripMetadata(
        Buffer.concat([
          PNG_SIG,
          chunk('IHDR', 'header'),
          Buffer.from([0, 0, 0]),
        ]),
        'image/png',
      ),
    ).toThrow('Truncated PNG chunk');
  });
});
