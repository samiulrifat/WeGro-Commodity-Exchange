import { useEffect, useState } from 'react';

/**
 * A blob (a photo on the phone) as an address an <img> can show; each
 * mount makes its own and releases it when done.
 */
export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const [url, setUrl] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) return;
    let made: string | null = null;
    let live = true;
    // Made after the commit, as useApiFile does, and released on cleanup.
    void Promise.resolve().then(() => {
      if (!live) return;
      made = URL.createObjectURL(blob);
      setUrl({ blob, url: made });
    });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [blob]);
  return blob && url?.blob === blob ? url.url : null;
}
