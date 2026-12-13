import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * The app's data, in SQLite (Node's built-in `node:sqlite`). This is the data plane of the blog
 * post: every task row carries its board's ID, and every board is a Permit tenant with that same
 * ID, so the tenant a check names is the partition the query reads.
 */

export interface User {
  key: string;
  email: string;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
}

export interface Board {
  id: string;
  title: string;
}

export interface Task {
  id: string;
  boardId: string;
  title: string;
  checked: boolean;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    key TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    email_verified INTEGER NOT NULL DEFAULT 0,
    first_name TEXT,
    last_name TEXT,
    onboarded INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS users_email ON users (email);
  CREATE TABLE IF NOT EXISTS boards (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    checked INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS tasks_board ON tasks (board_id);
`;

type Row = Record<string, unknown>;

const text = (value: unknown): string => String(value);
const nullableText = (value: unknown): string | null => (value === null ? null : String(value));

function toUser(row: Row): User {
  return {
    key: text(row['key']),
    email: text(row['email']),
    emailVerified: row['email_verified'] === 1,
    firstName: nullableText(row['first_name']),
    lastName: nullableText(row['last_name']),
  };
}

const toBoard = (row: Row): Board => ({ id: text(row['id']), title: text(row['title']) });

const toTask = (row: Row): Task => ({
  id: text(row['id']),
  boardId: text(row['board_id']),
  title: text(row['title']),
  checked: row['checked'] === 1,
});

export class Store {
  private readonly db: DatabaseSync;

  /** Opens (and creates) the database at `path`; `:memory:` keeps it in memory, for tests. */
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  /** The user, and whether their first list and Permit user have been written yet. */
  getUser(key: string): { user: User; onboarded: boolean } | undefined {
    const row = this.db.prepare('SELECT * FROM users WHERE key = ?').get(key);
    return row === undefined ? undefined : { user: toUser(row), onboarded: row['onboarded'] === 1 };
  }

  /** Inserts the user, or refreshes their profile if they exist. */
  saveUser(user: User): void {
    this.db
      .prepare(
        `INSERT INTO users (key, email, email_verified, first_name, last_name)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET email = excluded.email,
           email_verified = excluded.email_verified, first_name = excluded.first_name,
           last_name = excluded.last_name`,
      )
      .run(user.key, user.email, user.emailVerified ? 1 : 0, user.firstName, user.lastName);
  }

  markOnboarded(key: string): void {
    this.db.prepare('UPDATE users SET onboarded = 1 WHERE key = ?').run(key);
  }

  /** The users who signed in with this email and whose identity provider verified it. */
  findVerifiedUsersByEmail(email: string): User[] {
    return this.db
      .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE AND email_verified = 1')
      .all(email)
      .map(toUser);
  }

  createBoard(title: string): Board {
    const board = { id: randomUUID(), title };
    this.db.prepare('INSERT INTO boards (id, title) VALUES (?, ?)').run(board.id, board.title);
    return board;
  }

  getBoard(id: string): Board | undefined {
    const row = this.db.prepare('SELECT * FROM boards WHERE id = ?').get(id);
    return row === undefined ? undefined : toBoard(row);
  }

  /** The boards with these IDs, oldest first. */
  getBoards(ids: readonly string[]): Board[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(', ');
    return this.db
      .prepare(`SELECT * FROM boards WHERE id IN (${placeholders}) ORDER BY rowid`)
      .all(...ids)
      .map(toBoard);
  }

  renameBoard(id: string, title: string): Board | undefined {
    this.db.prepare('UPDATE boards SET title = ? WHERE id = ?').run(title, id);
    return this.getBoard(id);
  }

  /** Deletes the board and, through the foreign key, its tasks. */
  deleteBoard(id: string): boolean {
    return this.db.prepare('DELETE FROM boards WHERE id = ?').run(id).changes > 0;
  }

  /** The board's tasks, oldest first. */
  getTasks(boardId: string): Task[] {
    return this.db
      .prepare('SELECT * FROM tasks WHERE board_id = ? ORDER BY rowid')
      .all(boardId)
      .map(toTask);
  }

  createTask(boardId: string, title: string): Task {
    const task = { id: randomUUID(), boardId, title, checked: false };
    this.db
      .prepare('INSERT INTO tasks (id, board_id, title) VALUES (?, ?, ?)')
      .run(task.id, boardId, title);
    return task;
  }

  /** Updates a task of this board. A task of another board is left alone and gives `undefined`. */
  updateTask(
    boardId: string,
    taskId: string,
    update: { title?: string; checked?: boolean },
  ): Task | undefined {
    const row = this.db
      .prepare('SELECT * FROM tasks WHERE id = ? AND board_id = ?')
      .get(taskId, boardId);
    if (row === undefined) return undefined;
    const task = { ...toTask(row), ...update };
    this.db
      .prepare('UPDATE tasks SET title = ?, checked = ? WHERE id = ? AND board_id = ?')
      .run(task.title, task.checked ? 1 : 0, taskId, boardId);
    return task;
  }

  /** Deletes a task of this board; a task of another board is left alone. */
  deleteTask(boardId: string, taskId: string): boolean {
    return (
      this.db.prepare('DELETE FROM tasks WHERE id = ? AND board_id = ?').run(taskId, boardId)
        .changes > 0
    );
  }
}
