import type { Task } from '@/lib/tasks';
import type { AppUser } from '@/lib/users';

/** An answer from the API that was not a success; `message` is the API's own explanation. */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof data === 'object' && data !== null && 'message' in data
        ? String(data.message)
        : `HTTP ${response.status}`;
    throw new ApiError(response.status, message);
  }
  return data as T;
}

/** Calls /api/tasks as `user`: the `user` header is the Permit user key the API checks. */
function callTasks<T>(user: string, method: string, query = '', body?: object): Promise<T> {
  return call<T>(`/api/tasks${query}`, {
    method,
    headers: {
      user,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** The browser side of /api/tasks: one function per HTTP method, the action Permit checks. */
export const tasksApi = {
  list: (user: string) => callTasks<Task[]>(user, 'GET'),
  add: (user: string, text: string) => callTasks<Task>(user, 'POST', '', { text }),
  save: (user: string, task: Task) =>
    callTasks<Task>(user, 'PUT', `?id=${task.id}`, {
      text: task.text,
      isCompleted: task.isCompleted,
    }),
  setCompleted: (user: string, id: number, isCompleted: boolean) =>
    callTasks<Task>(user, 'PATCH', `?id=${id}`, { isCompleted }),
  remove: (user: string, id: number) => callTasks<{ message: string }>(user, 'DELETE', `?id=${id}`),
};

/** The users of the Permit environment, for the picker. */
export const listUsers = () => call<AppUser[]>('/api/users', { method: 'GET' });
