import type { MiddlewareHandler } from 'astro';
import { currentUser } from '@/lib/access';
import { getPermit } from '@/lib/permit';
import { readGuard } from '@/lib/read-guard';

/** Before rendering any page, asks Permit whether the user may `read` blogs. */
export const onRequest: MiddlewareHandler = (context, next) =>
  readGuard(getPermit(), currentUser(), context.url.pathname, next);
