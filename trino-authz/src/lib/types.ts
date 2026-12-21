export const PROJECT_STATUSES = ['active', 'planning', 'completed'] as const;
export const TASK_STATUSES = ['todo', 'in_progress', 'done'] as const;
export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/** A user of the Permit environment, with the roles they have in the `default` tenant. */
export interface DemoUser {
  key: string;
  email: string;
  firstName: string;
  lastName: string;
  roles: string[];
}

export interface Project {
  id: number;
  name: string;
  /** Masked (`Modernize ...`) for users who have `AddColumnMask` on the projects table. */
  description: string | null;
  status: string;
  createdBy: string;
  createdAt: string;
}

export interface Task {
  id: number;
  projectId: number;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  assignedTo: string | null;
  createdBy: string;
}

export interface ProjectInput {
  name: string;
  description: string;
  status: ProjectStatus;
}

export interface TaskInput {
  projectId: number;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignedTo: string;
}

export type TaskUpdate = Omit<TaskInput, 'projectId'>;

/** The JSON body of every error answer from the API routes. */
export interface ErrorBody {
  error: string;
  details?: string;
}
