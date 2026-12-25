import Link from 'next/link';
import { LOGIN_METHOD_KEYS, LOGIN_METHODS } from '@/lib/login-methods';
import { PAGE_KEYS, PAGES } from '@/lib/pages';
import { PERSONAS } from '@/lib/personas';
import { hrefWith } from '@/lib/selection';

const { href: userManagement } = PAGES.userManagement;

/** Logins and an invitation that are refused, to see the error panel. */
const ERRORS = [
  {
    href: hrefWith(userManagement, { user: 'carol@example.com', tenant: 'east' }),
    title: 'A user without a role in the tenant, whom Permit refuses',
  },
  {
    href: hrefWith(userManagement, { user: 'carol@example.com', tenant: 'east', method: 'bearer' }),
    title: 'The same user, whom the app’s login route refuses',
  },
  {
    href: hrefWith(userManagement, { user: 'olivia@example.com' }),
    title: 'A user whose JWT has expired',
  },
  {
    href: '/invite?invite_code=00000000-0000-4000-8000-000000000000',
    title: 'An invitation that does not exist',
  },
];

/** The element pages, the login methods, the errors to try and the demo users. */
export default function Home() {
  return (
    <>
      <h1 className="mb-4 text-4xl font-extrabold tracking-tight">Permit Elements demo</h1>
      <p className="mb-8 max-w-3xl text-lg text-zinc-600 dark:text-zinc-400">
        Permit Elements are embeddable UI components for access control. This app embeds all five
        kinds, and logs its users in to them with the login method you pick.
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
      <h2 className="mb-3 text-xl font-semibold">Login methods</h2>
      <ul className="mb-10 space-y-2 text-sm">
        {LOGIN_METHOD_KEYS.map((method) => (
          <li key={method}>
            <Link
              href={hrefWith(userManagement, { method })}
              className="font-medium text-violet-700 underline dark:text-violet-300"
            >
              {LOGIN_METHODS[method].title}
            </Link>
            : {LOGIN_METHODS[method].summary}.
          </li>
        ))}
      </ul>
      <h2 className="mb-3 text-xl font-semibold">Errors to try</h2>
      <ul className="mb-10 space-y-2 text-sm">
        {ERRORS.map(({ href, title }) => (
          <li key={href}>
            <Link
              href={href}
              className="font-medium text-violet-700 underline dark:text-violet-300"
            >
              {title}
            </Link>
          </li>
        ))}
      </ul>
      <h2 className="mb-3 text-xl font-semibold">Demo users</h2>
      <ul className="space-y-2 text-sm">
        {PERSONAS.map((persona) => (
          <li key={persona.key}>
            <span className="font-medium">
              {persona.firstName} {persona.lastName}
            </span>{' '}
            ({persona.key}): {persona.summary}.
          </li>
        ))}
      </ul>
    </>
  );
}
