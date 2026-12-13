import type { NextApiRequest, NextApiResponse } from 'next';
import { RESOURCE_KEY } from '#scripts/policy';
import { describePermitError, getPermit } from '@/lib/permit';
import {
  addTask,
  findTask,
  listTasks,
  parseId,
  parseText,
  removeTask,
  type Task,
  updateTask,
} from '@/lib/tasks';

type Message = { message: string };

/** Each HTTP method is the Permit action of the same name, in lowercase, on the `Task` resource. */
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
type Method = (typeof METHODS)[number];

function isMethod(method: string | undefined): method is Method {
  return METHODS.some((known) => known === method);
}

function body(req: NextApiRequest): Record<string, unknown> {
  return typeof req.body === 'object' && req.body !== null ? req.body : {};
}

function respondWithTask(res: NextApiResponse<Task | Message>, task: Task | undefined): void {
  if (task === undefined) {
    res.status(404).json({ message: 'task not found' });
    return;
  }
  res.status(200).json(task);
}

/** Runs the request once Permit has allowed the action. `task` is the task the request names. */
function handle(
  method: Method,
  user: string,
  task: Task | undefined,
  req: NextApiRequest,
  res: NextApiResponse<Task[] | Task | Message>,
) {
  if (method === 'GET') {
    res.status(200).json(listTasks());
    return;
  }
  if (method === 'POST') {
    const text = parseText(body(req)['text']);
    if (text === undefined) {
      res.status(400).json({ message: 'text must be 1 to 200 characters' });
      return;
    }
    res.status(201).json(addTask(text, user));
    return;
  }
  if (task === undefined) {
    res.status(404).json({ message: 'task not found' });
    return;
  }
  if (method === 'DELETE') {
    removeTask(task.id);
    res.status(200).json({ message: 'deleted' });
    return;
  }

  const { text: rawText, isCompleted } = body(req);
  if (typeof isCompleted !== 'boolean') {
    res.status(400).json({ message: 'isCompleted must be true or false' });
    return;
  }
  if (method === 'PATCH') {
    respondWithTask(res, updateTask(task.id, { isCompleted }));
    return;
  }
  const text = parseText(rawText);
  if (text === undefined) {
    res.status(400).json({ message: 'text must be 1 to 200 characters' });
    return;
  }
  respondWithTask(res, updateTask(task.id, { text, isCompleted }));
}

/**
 * The task list API. The `user` header says who the user is (401 without one); Permit says what
 * they may do (403 when it denies the method on the task).
 *
 * The check sends the task's `owner` attribute: the stored task's owner for a change to a task, the
 * user for a new task. Permit's ABAC rule lets paid users change the tasks they own. The owner
 * comes from the server's list, never from the request body, which the browser controls.
 *
 * The header stands in for authentication so the demo can switch users: anyone can send any user
 * key. A real app takes the user from its session; next-todo-auth0 does it with Auth0.
 */
export default async function tasks(
  req: NextApiRequest,
  res: NextApiResponse<Task[] | Task | Message>,
) {
  const user = req.headers['user'];
  if (typeof user !== 'string' || user === '') {
    res.status(401).json({ message: 'unauthorized' });
    return;
  }
  const method = req.method;
  if (!isMethod(method)) {
    res.setHeader('Allow', METHODS.join(', '));
    res.status(405).json({ message: 'method not allowed' });
    return;
  }

  let task: Task | undefined;
  const attributes: Record<string, string> = {};
  if (method === 'POST') {
    attributes['owner'] = user;
  } else if (method !== 'GET') {
    const id = parseId(req.query['id']);
    if (id === undefined) {
      res.status(400).json({ message: 'invalid id' });
      return;
    }
    task = findTask(id);
    if (task === undefined) {
      res.status(404).json({ message: 'task not found' });
      return;
    }
    attributes['owner'] = task.owner;
  }

  let allowed: boolean;
  try {
    // Permit check: the user key from the header, the method as the action, on a `Task` with its
    // owner.
    allowed = await getPermit().check(user, method.toLowerCase(), {
      type: RESOURCE_KEY,
      attributes,
    });
  } catch (error) {
    console.error(`Permit check failed for ${method} /api/tasks: ${describePermitError(error)}`);
    res.status(502).json({ message: 'permission check failed' });
    return;
  }
  if (!allowed) {
    res.status(403).json({ message: 'forbidden' });
    return;
  }
  handle(method, user, task, req, res);
}
