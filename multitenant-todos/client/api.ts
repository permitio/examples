/** The app's API, called with the signed-in user's Auth0 access token. */

export interface TaskList {
  id: string;
  title: string;
  /** The user's roles in this list's tenant, such as `admin` or `viewer`. */
  roles: string[];
}

export interface Task {
  id: string;
  boardId: string;
  title: string;
  checked: boolean;
}

export interface ClientConfig {
  auth0: { domain: string; clientId: string; audience: string };
}

/** An API answer other than 2xx, with the server's `error` message. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function errorOf(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => ({}))) as { error?: unknown };
  const message = typeof body.error === 'string' ? body.error : `HTTP ${response.status}`;
  return new ApiError(response.status, message);
}

export async function loadConfig(): Promise<ClientConfig> {
  const response = await fetch('/api/config');
  if (!response.ok) throw await errorOf(response);
  return (await response.json()) as ClientConfig;
}

export class Api {
  private readonly getToken: () => Promise<string>;

  constructor(getToken: () => Promise<string>) {
    this.getToken = getToken;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${await this.getToken()}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`/api/v1/${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw await errorOf(response);
    return (response.status === 204 ? undefined : await response.json()) as T;
  }

  lists(): Promise<TaskList[]> {
    return this.call('GET', 'boards');
  }

  addList(title: string): Promise<TaskList> {
    return this.call('POST', 'boards', { title });
  }

  renameList(listId: string, title: string): Promise<TaskList> {
    return this.call('PUT', `boards/${listId}`, { title });
  }

  deleteList(listId: string): Promise<void> {
    return this.call('DELETE', `boards/${listId}`);
  }

  shareList(listId: string, email: string, role: string): Promise<void> {
    return this.call('POST', `boards/${listId}/members`, { email, role });
  }

  tasks(listId: string): Promise<Task[]> {
    return this.call('GET', `boards/${listId}/tasks`);
  }

  addTask(listId: string, title: string): Promise<Task> {
    return this.call('POST', `boards/${listId}/tasks`, { title });
  }

  updateTask(
    listId: string,
    taskId: string,
    update: { title?: string; checked?: boolean },
  ): Promise<Task> {
    return this.call('PUT', `boards/${listId}/tasks/${taskId}`, update);
  }

  deleteTask(listId: string, taskId: string): Promise<void> {
    return this.call('DELETE', `boards/${listId}/tasks/${taskId}`);
  }
}
