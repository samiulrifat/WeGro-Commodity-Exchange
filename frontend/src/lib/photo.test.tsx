// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitScale, shrinkPhoto } from './photo';
import { useObjectUrl } from './use-object-url';

beforeEach(() => {
  Object.assign(URL, {
    createObjectURL: vi.fn(() => 'blob:photo'),
    revokeObjectURL: vi.fn(),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('shrinking a photo', () => {
  function canvasGives(blob: Blob | null) {
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
      done(blob),
    );
    return drawImage;
  }

  it('fits 1600 px at most, never enlarging', () => {
    expect(fitScale(4000, 3000)).toBe(0.4);
    expect(fitScale(1200, 900)).toBe(1);
  });

  it('redraws a big photo at 1600 px, keeping the smaller file', async () => {
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 4000, height: 3000, close })),
    );
    const drawImage = canvasGives(new Blob(['x']));
    const original = new Blob(['a much bigger photo']);
    const out = await shrinkPhoto(original);
    expect(out.size).toBe(1);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 1200);
    expect(close).toHaveBeenCalled();
  });

  it('keeps the original when redrawing does not make it smaller, or fails', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 800, height: 600, close: () => {} })),
    );
    canvasGives(new Blob(['a bigger redraw than the file']));
    const original = new Blob(['small']);
    expect(await shrinkPhoto(original)).toBe(original);
    canvasGives(null);
    expect(await shrinkPhoto(original)).toBe(original);
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new Error('not an image');
      }),
    );
    expect(await shrinkPhoto(original)).toBe(original);
  });
});

describe('showing a photo from the phone', () => {
  it('makes an address for it, releasing it when done', async () => {
    const revoke = vi.fn();
    Object.assign(URL, { revokeObjectURL: revoke });
    const { result, rerender, unmount } = renderHook(
      ({ blob }: { blob: Blob | null }) => useObjectUrl(blob),
      { initialProps: { blob: new Blob(['jpeg']) as Blob | null } },
    );
    await waitFor(() => expect(result.current).toBe('blob:photo'));
    rerender({ blob: null });
    expect(result.current).toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:photo');
    // Gone before the address was made: none is made.
    const quick = renderHook(() => useObjectUrl(new Blob(['x'])));
    quick.unmount();
    unmount();
  });
});
