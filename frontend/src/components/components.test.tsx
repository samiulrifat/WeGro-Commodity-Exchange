// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrintSheet } from './print-sheet';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.classList.remove('printing');
});

/** jsdom has no image decoding: each picture answers `decode`. */
function decodes(decode: () => Promise<void>) {
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    value: decode,
    configurable: true,
  });
}

describe('printing a sheet', () => {
  afterEach(() => {
    Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
  });

  it('waits for its pictures, even one that will not load', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    decodes(() => Promise.reject(new Error('broken')));
    const onDone = vi.fn();
    render(
      <PrintSheet onDone={onDone}>
        <img src="/a.png" alt="" />
        <img src="/a.png" alt="" />
      </PrintSheet>,
    );
    await waitFor(() => expect(print).toHaveBeenCalledOnce());
    act(() => void window.dispatchEvent(new Event('afterprint')));
    expect(onDone).toHaveBeenCalled();
  });

  it('does not print once closed before its pictures are ready', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    let ready!: () => void;
    decodes(
      () =>
        new Promise<void>((r) => {
          ready = r;
        }),
    );
    const { unmount } = render(
      <PrintSheet onDone={() => undefined}>
        <img src="/b.png" alt="" />
      </PrintSheet>,
    );
    unmount();
    ready();
    await new Promise((r) => setTimeout(r, 20));
    expect(print).not.toHaveBeenCalled();
    expect(document.body.classList.contains('printing')).toBe(false);
  });
});
