import type { APIRoute } from 'astro';
import { currentUser } from '@/lib/access';
import { permissionAnswer } from '@/lib/permission-answer';
import { getPermit } from '@/lib/permit';

/**
 * `GET /api/getPermissions.json?operation=update`: may the user in `src/utils/user.json` update (or
 * read, or delete) blogs? The user comes from the server, never from the request.
 */
export const GET: APIRoute = ({ url }) =>
  permissionAnswer(getPermit(), currentUser(), url.searchParams.get('operation'));
