import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from '@/components/language-switch';
import { ThemeSwitch } from '@/components/theme-switch';
import { Logo } from '@/components/logo';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { OfflineBanner } from '@/app/pwa/offline-banner';

/**
 * The frame of the public price pages: WeGro's grey page with the logo,
 * the language and a way to sign in at the top, and the prices below.
 */
export function PublicFrame({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh flex-col bg-muted">
      <OfflineBanner />
      <header className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 p-4 sm:px-6">
        <Link
          to="/prices"
          className="inline-flex min-h-11 items-center"
          aria-label={t('prices.title')}
        >
          <Logo className="h-8" />
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <LanguageSwitch />
          <ThemeSwitch />
          <Link
            to="/sign-in"
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'min-h-11',
            )}
          >
            {t('prices.signIn')}
          </Link>
        </div>
      </header>
      <main
        id="main"
        className="mx-auto grid w-full max-w-6xl content-start gap-6 px-4 pb-10 sm:px-6"
      >
        {children}
      </main>
    </div>
  );
}
