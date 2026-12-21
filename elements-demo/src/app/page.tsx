import Link from 'next/link';
import { PAGE_KEYS, PAGES } from '@/lib/pages';
import { PERSONAS } from '@/lib/personas';

export default function Home() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="mb-4 text-4xl font-extrabold tracking-tight">Permit Elements demo</h1>
      <p className="mb-8 max-w-3xl text-lg text-zinc-600 dark:text-zinc-400">
        Permit Elements are embeddable UI components for access control. This app embeds three of
        them and logs its users in with the frontendOnly method: the browser sends the user&apos;s
        JWT to Permit, which verifies it with the environment&apos;s JWKS. No backend login route is
        involved.
      </p>
      <div className="mb-10 grid gap-6 md:grid-cols-3">
        {PAGE_KEYS.map((key) => (
          <Link
            key={key}
            href={PAGES[key].href}
            className="rounded-lg border border-zinc-200 bg-white p-5 shadow-sm hover:border-violet-400 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <h2 className="mb-2 font-semibold">{PAGES[key].title}</h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">{PAGES[key].description}</p>
          </Link>
        ))}
      </div>
      <h2 className="mb-3 text-xl font-semibold">Demo users</h2>
      <ul className="space-y-2 text-sm">
        {PERSONAS.map((persona) => (
          <li key={persona.key}>
            <span className="font-medium">
              {persona.firstName} {persona.lastName}
            </span>{' '}
            ({persona.email}, {persona.role}): {persona.summary}.
          </li>
        ))}
      </ul>
    </div>
  );
}
