import { Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { chooseTheme, useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

/**
 * The sun and moon switch, beside EN | বাংলা: on is dark. Kept on this
 * device; until it is used, the device's own setting decides.
 */
export function ThemeSwitch({ className }: { className?: string }) {
  const { t } = useTranslation();
  const dark = useTheme() === 'dark';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label={t('theme.dark')}
      title={t('theme.dark')}
      onClick={() => chooseTheme(dark ? 'light' : 'dark')}
      className={cn(
        'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
        className,
      )}
    >
      <span className="relative flex h-8 w-14 items-center justify-between rounded-full border bg-muted px-1.5 text-muted-foreground">
        <Sun aria-hidden className="size-4" />
        <Moon aria-hidden className="size-4" />
        <span
          aria-hidden
          className={cn(
            'absolute top-0.5 left-0.5 flex size-6.5 items-center justify-center rounded-full bg-background shadow-sm transition-transform motion-reduce:transition-none',
            dark ? 'translate-x-6 text-foreground' : 'text-warning-strong',
          )}
        >
          {dark ? <Moon className="size-4" /> : <Sun className="size-4" />}
        </span>
      </span>
    </button>
  );
}
