import Link from 'next/link';
import { PERSONAS, type Persona } from '@/lib/personas';

/** Which demo user the page signs in to the Elements as. */
export function PersonaPicker({ href, current }: { href: string; current: Persona }) {
  return (
    <div className="mb-6">
      <p className="mb-2 text-sm font-medium">Signed in as</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {PERSONAS.map((persona) => (
          <Link
            key={persona.key}
            href={{ pathname: href, query: { user: persona.key } }}
            aria-current={persona.key === current.key ? 'true' : undefined}
            className={
              persona.key === current.key
                ? 'rounded-lg border-2 border-violet-600 p-3'
                : 'rounded-lg border-2 border-zinc-200 p-3 hover:border-violet-300 dark:border-zinc-800'
            }
          >
            <span className="block font-medium">
              {persona.firstName} {persona.lastName}{' '}
              <span className="text-xs text-zinc-500">({persona.role})</span>
            </span>
            <span className="block text-xs text-zinc-500 dark:text-zinc-400">
              {persona.summary}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
