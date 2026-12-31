import { useSyncExternalStore } from 'react';
import { storage } from './storage';

/**
 * Light or dark. The device's own setting decides until the person picks with
 * the sun and moon switch; the pick is kept on this device only. index.html
 * sets the class before the first paint, so a dark page never flashes white.
 */
export type Theme = 'light' | 'dark';

export const THEME_KEY = 'wegro.theme';

/** The browser bar's colour: WeGro's green, or the dark page's own. */
const BAR = { light: '#045747', dark: '#0f1716' } as const;

const listeners = new Set<() => void>();

function deviceDark(): boolean {
  return (
    globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  );
}

/** What the person picked on this device, if anything. */
export function chosenTheme(): Theme | null {
  const value = storage.get(THEME_KEY);
  return value === 'light' || value === 'dark' ? value : null;
}

export function currentTheme(): Theme {
  return chosenTheme() ?? (deviceDark() ? 'dark' : 'light');
}

function apply(): void {
  const theme = currentTheme();
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', BAR[theme]);
  for (const listener of listeners) listener();
}

export function chooseTheme(theme: Theme): void {
  storage.set(THEME_KEY, theme);
  apply();
}

/** At start-up: follow the device setting and other tabs' picks. */
export function watchTheme(): void {
  apply();
  globalThis
    .matchMedia?.('(prefers-color-scheme: dark)')
    .addEventListener?.('change', apply);
  globalThis.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY) apply();
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, currentTheme);
}
