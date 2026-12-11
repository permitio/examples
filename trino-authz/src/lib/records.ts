import type { Project, Task } from '@/lib/types';
import type { TrinoRow } from '@/lib/trino';

/** Trino returns the tables' snake_case columns; the app's types are camelCase. */

function text(row: TrinoRow, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') {
    throw new TypeError(`Column ${column} is ${JSON.stringify(value)}, expected text`);
  }
  return value;
}

function nullableText(row: TrinoRow, column: string): string | null {
  return row[column] === null || row[column] === undefined ? null : text(row, column);
}

function integer(row: TrinoRow, column: string): number {
  const value = row[column];
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new TypeError(`Column ${column} is ${JSON.stringify(value)}, expected an integer`);
  }
  return value;
}

export function toProject(row: TrinoRow): Project {
  return {
    id: integer(row, 'id'),
    name: text(row, 'name'),
    description: nullableText(row, 'description'),
    status: text(row, 'status'),
    createdBy: text(row, 'created_by'),
    createdAt: text(row, 'created_at'),
  };
}

export function toTask(row: TrinoRow): Task {
  return {
    id: integer(row, 'id'),
    projectId: integer(row, 'project_id'),
    title: text(row, 'title'),
    description: nullableText(row, 'description'),
    status: text(row, 'status'),
    priority: text(row, 'priority'),
    assignedTo: nullableText(row, 'assigned_to'),
    createdBy: text(row, 'created_by'),
  };
}

/** The row count of an INSERT, UPDATE or DELETE: Trino answers one row with one `rows` column. */
export function affectedRows(rows: TrinoRow[]): number {
  const count = rows[0]?.['rows'];
  if (typeof count !== 'number') {
    throw new TypeError(`Expected a row count, got ${JSON.stringify(rows)}`);
  }
  return count;
}
