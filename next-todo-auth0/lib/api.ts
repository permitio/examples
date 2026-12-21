import type { Task } from '@/lib/tasks';

/** An answer from /api/tasks that was not a success; `message` is the API's own explanation. */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, query = '', body?: object): Promise<T> {
  const response = await fetch(`/api/tasks${query}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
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

/** The browser side of /api/tasks: one function per HTTP method, the action Permit checks. */
export const tasksApi = {
  list: () => call<Task[]>('GET'),
  add: (text: string) => call<Task>('POST', '', { text }),
  save: (task: Task) =>
    call<Task>('PUT', `?id=${task.id}`, { text: task.text, isCompleted: task.isCompleted }),
  setCompleted: (id: number, isCompleted: boolean) =>
    call<Task>('PATCH', `?id=${id}`, { isCompleted }),
  remove: (id: number) => call<{ message: string }>('DELETE', `?id=${id}`),
};
