import Link from 'next/link';
import type { ReactNode } from 'react';

/** One choice of a picker. Its address holds everything the visitor has picked. */
export function Choice({
  href,
  selected,
  title,
  note,
  children,
}: {
  href: string;
  selected: boolean;
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={selected ? 'true' : undefined}
      className={
        selected
          ? 'rounded-lg border-2 border-violet-600 p-3'
          : 'rounded-lg border-2 border-zinc-200 p-3 hover:border-violet-300 dark:border-zinc-800'
      }
    >
      <span className="block font-medium">
        {title}
        {note === undefined ? null : <span className="text-xs text-zinc-500"> ({note})</span>}
      </span>
      <span className="block text-xs text-zinc-500 dark:text-zinc-400">{children}</span>
    </Link>
  );
}
