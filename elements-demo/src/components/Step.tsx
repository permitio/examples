import type { ReactNode } from 'react';

/** One numbered step of an element page. */
export function Step({
  number,
  title,
  description,
  children,
}: {
  number: number;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="mb-6 rounded-lg border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="flex items-center gap-2 text-xl font-semibold wrap-anywhere">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-violet-600 text-sm text-white">
          {number}
        </span>
        {title}
      </h2>
      <p className="mt-1 mb-4 text-sm text-zinc-500 dark:text-zinc-400">{description}</p>
      {children}
    </section>
  );
}
