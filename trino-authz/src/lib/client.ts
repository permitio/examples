import type {
  DemoUser,
  ErrorBody,
  Project,
  ProjectInput,
  Task,
  TaskInput,
  TaskUpdate,
} from '@/lib/types';

/** An error answer from one of the app's API routes. */
export class ApiError extends Error {
  readonly status: number;
  readonly details: string | undefined;

  constructor(status: number, body: ErrorBody) {
    super(body.error);
    this.name = 'ApiError';
    this.status = status;
    this.details = body.details;
  }
}

async function request<T>(path: string, user: string | null, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (user !== null) headers.set('x-user', user);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ErrorBody | null;
    throw new ApiError(response.status, body ?? { error: `Request failed (${response.status})` });
  }
  return (await response.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

export const api = {
  users: () => request<DemoUser[]>('/api/users', null),
  projects: {
    list: (user: string) => request<Project[]>('/api/projects', user),
    create: (user: string, input: ProjectInput) =>
      request<{ id: number }>('/api/projects', user, json('POST', input)),
    update: (user: string, id: number, input: ProjectInput) =>
      request<{ id: number }>('/api/projects', user, json('PUT', { id, ...input })),
    remove: (user: string, id: number) =>
      request<{ id: number }>(`/api/projects?id=${id}`, user, { method: 'DELETE' }),
  },
  tasks: {
    list: (user: string) => request<Task[]>('/api/tasks', user),
    create: (user: string, input: TaskInput) =>
      request<{ id: number }>('/api/tasks', user, json('POST', input)),
    update: (user: string, id: number, input: TaskUpdate) =>
      request<{ id: number }>('/api/tasks', user, json('PUT', { id, ...input })),
    remove: (user: string, id: number) =>
      request<{ id: number }>(`/api/tasks?id=${id}`, user, { method: 'DELETE' }),
  },
};
