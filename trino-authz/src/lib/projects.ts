import { affectedRows, toProject } from '@/lib/records';
import { sqlId, sqlNullableString, sqlString, sqlTimestamp } from '@/lib/sql';
import { runQuery } from '@/lib/trino';
import type { Project, ProjectInput } from '@/lib/types';

/**
 * The projects table, read and written through Trino as the signed-in demo user. None of these
 * functions checks permissions: Trino asks the PDP for every statement, applies the user's row
 * filters and column masks, and rejects what the user may not do.
 */

export async function listProjects(user: string): Promise<Project[]> {
  const rows = await runQuery('SELECT * FROM projects ORDER BY id', user);
  return rows.map(toProject);
}

/**
 * Inserts with an explicit id: Trino's PostgreSQL connector writes every column, so it cannot leave
 * `id` to the table's SERIAL default.
 */
export async function createProject(
  user: string,
  input: ProjectInput,
  now: Date = new Date(),
): Promise<number> {
  const [next] = await runQuery('SELECT COALESCE(MAX(id), 0) + 1 AS id FROM projects', user);
  const id = sqlId(next?.['id']);
  await runQuery(
    `INSERT INTO projects (id, name, description, status, created_by, created_at, updated_at)
     VALUES (${id}, ${sqlString(input.name)}, ${sqlNullableString(input.description)},
       ${sqlString(input.status)}, ${sqlString(user)}, ${sqlTimestamp(now)}, ${sqlTimestamp(now)})`,
    user,
  );
  return Number(id);
}

/** Returns false when no project has that id (or the user's row filter hides it). */
export async function updateProject(
  user: string,
  id: number,
  input: ProjectInput,
  now: Date = new Date(),
): Promise<boolean> {
  const rows = await runQuery(
    `UPDATE projects SET name = ${sqlString(input.name)},
       description = ${sqlNullableString(input.description)},
       status = ${sqlString(input.status)}, updated_at = ${sqlTimestamp(now)}
     WHERE id = ${sqlId(id)}`,
    user,
  );
  return affectedRows(rows) > 0;
}

/**
 * Returns false when no project has that id. PostgreSQL deletes the project's tasks with it (`ON
 * DELETE CASCADE`), without a Trino check on the tasks table.
 */
export async function deleteProject(user: string, id: number): Promise<boolean> {
  const rows = await runQuery(`DELETE FROM projects WHERE id = ${sqlId(id)}`, user);
  return affectedRows(rows) > 0;
}
