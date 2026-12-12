import { type Checker, mayUser, type User } from '@/lib/access';
import { describePermitError } from '@/lib/permit';

/** API routes, Astro's assets and the files in public/ need no `read` check. */
function isOpen(pathname: string): boolean {
  return (
    ['/api/', '/_', '/images/'].some((prefix) => pathname.startsWith(prefix)) ||
    pathname === '/favicon.svg'
  );
}

function page(status: number, title: string, text: string): Response {
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>` +
    `<body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/**
 * Renders a page only if Permit lets the user `read` blogs: 403 when it denies, 502 when the PDP
 * gives no answer. API routes and Astro's own assets pass through.
 */
export async function readGuard(
  permit: Checker,
  user: User,
  pathname: string,
  next: () => Promise<Response>,
): Promise<Response> {
  if (isOpen(pathname)) return next();
  let allowed: boolean;
  try {
    allowed = await mayUser(permit, user.key, 'read');
  } catch (error) {
    console.error(`Permit check failed for ${user.key} read: ${describePermitError(error)}`);
    return page(
      502,
      'No answer from Permit',
      'The permission check failed: the PDP gave no answer.',
    );
  }
  if (!allowed) {
    return page(
      403,
      'Not permitted',
      `Permit does not let ${user.key} read blogs. Give the user a role with the read action on ` +
        'Blog in the blog-tenant tenant.',
    );
  }
  return next();
}
