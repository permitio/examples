import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { HttpError, permitCall } from '#src/errors';
import { activeUser, denied, idParam, titleOf } from '#src/http';
import type { AppPermit } from '#src/permit';
import type { TaskAction } from '#src/policy';
import type { Store } from '#src/store';

/** The tasks of one list: `/api/v1/boards/:boardId/tasks`. */
export default function tasks(store: Store, permit: AppPermit): express.Router {
  const router = express.Router({ mergeParams: true });
  // 300 task calls a minute per client, within the API's limit: the page polls every 5 seconds.
  router.use(
    rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }),
  );

  /**
   * Answers the list ID once Permit allows the user `task:<action>` in the list's tenant. The check
   * comes before any read, so a list the user has no role in answers 403 whether it exists or not.
   */
  async function authorize(req: express.Request, action: TaskAction): Promise<string> {
    const boardId = idParam(req, 'boardId');
    // permissions check: the tenant is the list, so a role in another list grants nothing here
    const permitted = await permitCall(`check task:${action}`, () =>
      permit.check(activeUser(req).key, action, { type: 'task', tenant: boardId }),
    );
    if (!permitted) throw denied(`task:${action}`);
    if (store.getBoard(boardId) === undefined) throw new HttpError(404, 'No such list');
    return boardId;
  }

  router.get('/', async (req, res) => {
    const boardId = await authorize(req, 'read');
    res.json(store.getTasks(boardId));
  });

  router.post('/', async (req, res) => {
    const boardId = await authorize(req, 'create');
    res.status(201).json(store.createTask(boardId, titleOf(req.body)));
  });

  router.put('/:taskId', async (req, res) => {
    const boardId = await authorize(req, 'update');
    const taskId = idParam(req, 'taskId');
    const body = (req.body ?? {}) as { title?: unknown; checked?: unknown };
    const update: { title?: string; checked?: boolean } = {};
    if (body.title !== undefined) update.title = titleOf(body);
    if (body.checked !== undefined) {
      if (typeof body.checked !== 'boolean') throw new HttpError(422, 'checked must be a boolean');
      update.checked = body.checked;
    }
    // The update names the list too: a task ID from another list is not found here.
    const task = store.updateTask(boardId, taskId, update);
    if (task === undefined) throw new HttpError(404, 'No such task');
    res.json(task);
  });

  router.delete('/:taskId', async (req, res) => {
    const boardId = await authorize(req, 'delete');
    if (!store.deleteTask(boardId, idParam(req, 'taskId')))
      throw new HttpError(404, 'No such task');
    res.sendStatus(204);
  });

  return router;
}
