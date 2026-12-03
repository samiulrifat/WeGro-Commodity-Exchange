/** A cash list's place in the address: its tab, what was searched, the page. */
export interface CashSearch {
  tab?: string;
  q?: string;
  page?: number;
}

export function parseCashSearch(raw: Record<string, unknown>): CashSearch {
  const page = Number(raw.page);
  const q = typeof raw.q === 'string' ? raw.q.trim().slice(0, 100) : '';
  const tab =
    typeof raw.tab === 'string' && /^[a-z-]{1,20}$/.test(raw.tab)
      ? raw.tab
      : undefined;
  return {
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
    ...(q ? { q } : {}),
    ...(tab ? { tab } : {}),
  };
}

/** The tab asked for, if it is one of `tabs`; else the first. */
export function tabOf<T extends string>(tabs: readonly T[], asked?: string): T {
  return tabs.find((x) => x === asked) ?? tabs[0]!;
}
