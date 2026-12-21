import { affectedRows, toTask } from '@/lib/records';
import { sqlId, sqlNullableString, sqlString, sqlTimestamp } from '@/lib/sql';
import { runQuery } from '@/lib/trino';
import type { Task, TaskInput, TaskUpdate } from '@/lib/types';

/** The tasks table, through Trino as the demo user. See lib/projects.ts. */

export async function listTasks(user: string): Promise<Task[]> {
  const rows = await runQuery('SELECT * FROM tasks ORDER BY id', user);
  return rows.map(toTask);
}

export async function createTask(
  user: string,
  input: TaskInput,
  now: Date = new Date(),
): Promise<number> {
  const [next] = await runQuery('SELECT COALESCE(MAX(id), 0) + 1 AS id FROM tasks', user);
  const id = sqlId(next?.['id']);
  await runQuery(
    `INSERT INTO tasks (id, project_id, title, description, status, priority, assigned_to,
       created_by, created_at, updated_at)
     VALUES (${id}, ${sqlId(input.projectId)}, ${sqlString(input.title)},
       ${sqlNullableString(input.description)}, ${sqlString(input.status)},
       ${sqlString(input.priority)}, ${sqlNullableString(input.assignedTo)}, ${sqlString(user)},
       ${sqlTimestamp(now)}, ${sqlTimestamp(now)})`,
    user,
  );
  return Number(id);
}

export async function updateTask(
  user: string,
  id: number,
  input: TaskUpdate,
  now: Date = new Date(),
): Promise<boolean> {
  const rows = await runQuery(
    `UPDATE tasks SET title = ${sqlString(input.title)},
       description = ${sqlNullableString(input.description)},
       status = ${sqlString(input.status)}, priority = ${sqlString(input.priority)},
       assigned_to = ${sqlNullableString(input.assignedTo)}, updated_at = ${sqlTimestamp(now)}
     WHERE id = ${sqlId(id)}`,
    user,
  );
  return affectedRows(rows) > 0;
}

export async function deleteTask(user: string, id: number): Promise<boolean> {
  const rows = await runQuery(`DELETE FROM tasks WHERE id = ${sqlId(id)}`, user);
  return affectedRows(rows) > 0;
}
