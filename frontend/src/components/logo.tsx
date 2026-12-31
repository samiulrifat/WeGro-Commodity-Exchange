import logo from '@/assets/brand/wegro-logo.svg';
import logoOnDark from '@/assets/brand/wegro-logo-on-dark.svg';
import mark from '@/assets/brand/wegro-mark.svg';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

interface LogoProps {
  /** The full wordmark, or the leafed "O" alone for tight spaces. */
  variant?: 'full' | 'mark';
  /**
   * On a dark or brand-green background: the wordmark's green turns white.
   * Left out, it follows the theme; false keeps it green (the printed receipt).
   */
  onDark?: boolean;
  className?: string;
}

export function Logo({ variant = 'full', onDark, className }: LogoProps) {
  const dark = useTheme() === 'dark';
  const white = onDark ?? dark;
  const src = variant === 'mark' ? mark : white ? logoOnDark : logo;
  return (
    <img
      src={src}
      alt="WeGro"
      className={cn(variant === 'mark' ? 'size-8' : 'h-8 w-auto', className)}
    />
  );
}
