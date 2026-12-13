/** A to-do item. The list lives in the server's memory and starts again on each restart. */
export interface Task {
  id: number;
  text: string;
  isCompleted: boolean;
  /** The key of the user who added the task. Permit's ABAC rule reads it as `resource.owner`. */
  owner: string;
}

/** The owner of the starting tasks. */
export const SEED_OWNER = 'admin@permit-todo.app';

const MAX_TEXT_LENGTH = 200;

const SEED: readonly Omit<Task, 'id'>[] = [
  { text: 'Learn Next.js', isCompleted: true, owner: SEED_OWNER },
  { text: 'Learn React.js', isCompleted: false, owner: SEED_OWNER },
  { text: 'Learn ReactNative', isCompleted: false, owner: SEED_OWNER },
];

let tasks: Task[] = [];
let nextId = 1;

/** Puts the list back to its three starting tasks. */
export function resetTasks(): void {
  tasks = SEED.map((task, index) => ({ ...task, id: index + 1 }));
  nextId = tasks.length + 1;
}

resetTasks();

export function listTasks(): Task[] {
  return tasks.map((task) => ({ ...task }));
}

/** The task with this ID, or undefined when there is none. */
export function findTask(id: number): Task | undefined {
  const task = tasks.find((candidate) => candidate.id === id);
  return task === undefined ? undefined : { ...task };
}

export function addTask(text: string, owner: string): Task {
  const task = { id: nextId, text, isCompleted: false, owner };
  nextId += 1;
  tasks.push(task);
  return { ...task };
}

/** Changes a task's fields. Returns the updated task, or undefined when there is no such task. */
export function updateTask(
  id: number,
  changes: Partial<Pick<Task, 'text' | 'isCompleted'>>,
): Task | undefined {
  const task = tasks.find((candidate) => candidate.id === id);
  if (task === undefined) return undefined;
  Object.assign(task, changes);
  return { ...task };
}

/** Removes a task. Returns false when there is no such task. */
export function removeTask(id: number): boolean {
  const before = tasks.length;
  tasks = tasks.filter((task) => task.id !== id);
  return tasks.length !== before;
}

/** The task ID in a `?id=` query value, or undefined when it is not a positive integer. */
export function parseId(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

/** A task text from a request body: trimmed, non-empty and at most 200 characters. */
export function parseText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' || text.length > MAX_TEXT_LENGTH ? undefined : text;
}
