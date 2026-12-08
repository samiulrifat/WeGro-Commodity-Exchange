import type { ReactNode } from 'react';

/** A titled part of a dashboard below its headline figures. */
export function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  // Laid out only once scrolled near: on a phone the page opens with what
  // is on screen, not the charts below.
  return (
    <section
      aria-labelledby={id}
      className="grid gap-4 [contain-intrinsic-size:auto_480px] [content-visibility:auto]"
    >
      <div>
        <h2 id={id} className="text-xl font-bold">
          {title}
        </h2>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}
