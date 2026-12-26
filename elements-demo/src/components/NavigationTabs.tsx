'use client';

import Link from 'next/link';
import { useElementsSession } from '@/components/ElementsSession';
import { PAGE_KEYS, PAGES, type PageKey } from '@/lib/pages';
import { hrefWith } from '@/lib/selection';

/** The element pages, keeping what the visitor picked. */
export function NavigationTabs({ active }: { active: PageKey }) {
  const { selection } = useElementsSession();
  return (
    <nav className="mb-6 flex flex-wrap gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-800">
      {PAGE_KEYS.map((key) => (
        <Link
          key={key}
          href={hrefWith(PAGES[key].href, selection)}
          aria-current={key === active ? 'page' : undefined}
          className={
            key === active
              ? 'flex-1 rounded-md bg-white px-3 py-2 text-center text-sm font-medium shadow-sm dark:bg-zinc-950'
              : 'flex-1 rounded-md px-3 py-2 text-center text-sm font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
          }
        >
          {PAGES[key].title}
        </Link>
      ))}
    </nav>
  );
}
