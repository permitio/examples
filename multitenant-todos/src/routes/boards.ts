import express from 'express';
import { HttpError, PermitError, describeError, permitCall, statusOf } from '#src/errors';
import { activeUser, denied, idParam, titleOf } from '#src/http';
import type { AppPermit } from '#src/permit';
import { OWNER_ROLE, isShareRole } from '#src/policy';
import type { Board, Store } from '#src/store';
import tasks from '#src/routes/tasks';

const TENANT_PREFIX = '__tenant:';
const MAX_EMAIL = 254;

/**
 * Creates a list for `owner`. Creating a list changes what Permit has to know: the list goes in a
 * new tenant whose key is the list's ID, and the owner gets the `admin` role in that tenant. If
 * Permit refuses either write, the list is removed again.
 */
export async function createBoard(
  store: Store,
  permit: AppPermit,
  owner: string,
  title: string,
): Promise<Board> {
  const board = store.createBoard(title);
  try {
    await permitCall('create the tenant', () =>
      permit.api.tenants.create({ key: board.id, name: title }),
    );
    await permitCall(`assign ${OWNER_ROLE}`, () =>
      permit.api.users.assignRole({ user: owner, role: OWNER_ROLE, tenant: board.id }),
    );
  } catch (err) {
    store.deleteBoard(board.id);
    // The tenant may not exist (its create failed); anything else is worth a line in the log.
    await permit.api.tenants.delete(board.id).catch((cleanup: unknown) => {
      if (statusOf(cleanup) !== 404)
        console.error(`Could not delete tenant ${board.id}: ${describeError(cleanup)}`);
    });
    throw err;
  }
  return board;
}

export default function boards(store: Store, permit: AppPermit): express.Router {
  const router = express.Router();

  router.get('/', async (req, res) => {
    const user = activeUser(req);
    // Listing is the special case: the request names no list, so there is no tenant to check.
    // Instead the PDP answers which tenants the user has permissions in, and since each tenant key
    // is a list ID, those are the lists to show.
    const permissions = await permitCall("read the user's permissions", () =>
      permit.getUserPermissions(user.key),
    );
    const roles = new Map<string, string[]>();
    for (const [key, entry] of Object.entries(permissions)) {
      if (key.startsWith(TENANT_PREFIX) && entry.permissions.includes('board:read'))
        roles.set(key.slice(TENANT_PREFIX.length), entry.roles ?? []);
    }
    const lists = store.getBoards([...roles.keys()]);
    res.json(lists.map((board) => ({ ...board, roles: roles.get(board.id) ?? [] })));
  });

  router.post('/', async (req, res) => {
    // Anyone signed in may create a list: it is a new tenant, where they become admin.
    const board = await createBoard(store, permit, activeUser(req).key, titleOf(req.body));
    res.status(201).json({ ...board, roles: [OWNER_ROLE] });
  });

  router.put('/:boardId', async (req, res) => {
    const boardId = idParam(req, 'boardId');

    // permissions check: may this user update boards in this list's tenant?
    const permitted = await permitCall('check board:update', () =>
      permit.check(activeUser(req).key, 'update', { type: 'board', tenant: boardId }),
    );
    if (!permitted) throw denied('board:update');

    const title = titleOf(req.body);
    const board = store.renameBoard(boardId, title);
    if (board === undefined) throw new HttpError(404, 'No such list');
    await permitCall('rename the tenant', () =>
      permit.api.tenants.update(boardId, { name: title }),
    );
    res.json(board);
  });

  router.delete('/:boardId', async (req, res) => {
    const boardId = idParam(req, 'boardId');

    // permissions check: may this user delete boards in this list's tenant?
    const permitted = await permitCall('check board:delete', () =>
      permit.check(activeUser(req).key, 'delete', { type: 'board', tenant: boardId }),
    );
    if (!permitted) throw denied('board:delete');

    if (store.getBoard(boardId) === undefined) throw new HttpError(404, 'No such list');
    // Deleting the tenant also removes every role in it, so no one keeps access to the old ID.
    await permitCall('delete the tenant', () => permit.api.tenants.delete(boardId));
    store.deleteBoard(boardId);
    res.sendStatus(204);
  });

  router.post('/:boardId/members', async (req, res) => {
    const boardId = idParam(req, 'boardId');

    // permissions check: may this user share this list?
    const permitted = await permitCall('check board:share', () =>
      permit.check(activeUser(req).key, 'share', { type: 'board', tenant: boardId }),
    );
    if (!permitted) throw denied('board:share');

    const { email, role } = (req.body ?? {}) as { email?: unknown; role?: unknown };
    if (typeof email !== 'string' || email.trim() === '' || email.length > MAX_EMAIL)
      throw new HttpError(422, 'email is required');
    if (!isShareRole(role)) throw new HttpError(422, 'role must be admin or viewer');
    if (store.getBoard(boardId) === undefined) throw new HttpError(404, 'No such list');

    // Only a verified email may receive a list: anyone can sign up with an address they don't own.
    const matches = store.findVerifiedUsersByEmail(email.trim());
    if (matches.length === 0)
      throw new HttpError(404, 'No one has signed in to the app with this verified email yet');
    if (matches.length > 1)
      throw new HttpError(409, 'Several users signed in with this email; share by another one');
    const member = matches[0];
    if (member === undefined) throw new HttpError(404, 'No such user');

    try {
      // The member gets the role in this list's tenant only: their other lists don't change.
      await permit.api.users.assignRole({ user: member.key, role, tenant: boardId });
    } catch (err) {
      // 409: they hold this role here already, which is what was asked for.
      if (statusOf(err) !== 409) throw new PermitError(`assign ${role}`, err);
    }
    res.status(201).json({ email: member.email, role });
  });

  router.use('/:boardId/tasks', tasks(store, permit));

  return router;
}
