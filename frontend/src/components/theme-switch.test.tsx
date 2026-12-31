// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { initI18n } from '@/i18n';
import {
  chooseTheme,
  chosenTheme,
  currentTheme,
  THEME_KEY,
  watchTheme,
} from '@/lib/theme';
import { Logo } from './logo';
import { ThemeSwitch } from './theme-switch';

/** The device's own light or dark setting, which can change while open. */
function device(dark: boolean, { listens = true } = {}) {
  const listeners: Array<() => void> = [];
  const query = {
    matches: dark,
    ...(listens && {
      addEventListener: (_: string, listener: () => void) =>
        listeners.push(listener),
    }),
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => query),
  );
  return {
    turn(to: boolean) {
      query.matches = to;
      for (const listener of listeners) listener();
    },
  };
}

const html = () => document.documentElement;
const bar = () =>
  document.querySelector('meta[name="theme-color"]')?.getAttribute('content');

beforeAll(async () => {
  await initI18n('en');
});

beforeEach(() => {
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = '#045747';
  document.head.append(meta);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  html().classList.remove('dark');
  document.head.querySelector('meta[name="theme-color"]')?.remove();
});

describe('the theme', () => {
  it('follows the device until the person picks, then keeps the pick', () => {
    device(true);
    expect(chosenTheme()).toBeNull();
    expect(currentTheme()).toBe('dark');
    chooseTheme('light');
    expect(localStorage.getItem(THEME_KEY)).toBe('light');
    expect(currentTheme()).toBe('light');
    expect(html().classList.contains('dark')).toBe(false);
    expect(bar()).toBe('#045747');
    chooseTheme('dark');
    expect(html().classList.contains('dark')).toBe(true);
    expect(bar()).toBe('#0f1716');
  });

  it('is light on a device that cannot say, and ignores a stray value', () => {
    localStorage.setItem(THEME_KEY, 'sepia');
    expect(chosenTheme()).toBeNull();
    expect(currentTheme()).toBe('light');
  });

  it('keeps up with the device setting and with other tabs', () => {
    const phone = device(false);
    watchTheme();
    expect(html().classList.contains('dark')).toBe(false);
    phone.turn(true);
    expect(html().classList.contains('dark')).toBe(true);
    // Another tab picked light: this one follows.
    localStorage.setItem(THEME_KEY, 'light');
    window.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
    expect(html().classList.contains('dark')).toBe(true);
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY }));
    expect(html().classList.contains('dark')).toBe(false);
  });

  it('still starts on a browser that cannot report changes', () => {
    device(true, { listens: false });
    watchTheme();
    expect(html().classList.contains('dark')).toBe(true);
  });
});

describe('the sun and moon switch', () => {
  it('turns dark on and off, and the logo turns white with it', async () => {
    device(false);
    render(
      <>
        <ThemeSwitch />
        <Logo />
        <Logo onDark={false} />
      </>,
    );
    const toggle = screen.getByRole('switch', { name: 'Dark Mode' });
    const [logo, printed] = screen.getAllByRole('img', { name: 'WeGro' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    const green = logo!.getAttribute('src');
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(html().classList.contains('dark')).toBe(true);
    expect(logo!.getAttribute('src')).not.toBe(green);
    // The printed receipt's logo stays green.
    expect(printed!.getAttribute('src')).toBe(green);
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    act(() => chooseTheme('dark'));
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });
});
