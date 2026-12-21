import type { Session } from '@supabase/supabase-js';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { changeTodo, checkPermission, type TodoChange } from '@/lib/functions';
import { supabase } from '@/lib/supabase';

interface TodoRow {
  id: number;
  created_at: string;
  todo: string;
  isdone: boolean;
}

/** The actions the page asks Permit about; reading needs no permission. */
const CHECKED_ACTIONS = ['create', 'update', 'delete'] as const;
type CheckedAction = (typeof CHECKED_ACTIONS)[number];
type Permissions = Record<CheckedAction, boolean>;

interface Notice {
  kind: 'denied' | 'error';
  text: string;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The to-do list. Anyone may read it. A signed-in user's create, update and delete go to the
 * `todos` Edge Function, which asks Permit first; the bar under the header shows what the
 * check-permission function says the user may do.
 */
/** Reads the list; row-level security lets anyone read it. */
async function fetchTodos(): Promise<TodoRow[]> {
  const { data, error } = await supabase
    .from('TODOS')
    .select('id, created_at, todo, isdone')
    .order('id');
  if (error !== null) throw new Error(`Loading the to-dos failed: ${error.message}`);
  return data;
}

/** What check-permission answers for each action, for the signed-in user. */
async function fetchPermissions(): Promise<Permissions> {
  const [create, update, remove] = await Promise.all(
    CHECKED_ACTIONS.map((action) => checkPermission(supabase, action)),
  );
  return { create: create === true, update: update === true, delete: remove === true };
}

export default function Todo() {
  const [session, setSession] = useState<Session | null>(null);
  const [todoList, setTodoList] = useState<TodoRow[]>([]);
  // Kept with the user they were checked for, so another user never sees them.
  const [checked, setChecked] = useState<{ userId: string; permissions: Permissions } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [newTodo, setNewTodo] = useState('');
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const showError = useCallback((error: unknown) => {
    setNotice({ kind: 'error', text: message(error) });
  }, []);

  useEffect(() => {
    fetchTodos().then(setTodoList, showError);
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, [showError]);

  const userId = session?.user.id;
  useEffect(() => {
    if (userId === undefined) return;
    let current = true;
    fetchPermissions().then(
      (permissions) => {
        if (current) setChecked({ userId, permissions });
      },
      (error: unknown) => {
        if (current) showError(error);
      },
    );
    return () => {
      current = false;
    };
  }, [userId, showError]);
  const permissions = checked !== null && checked.userId === userId ? checked.permissions : null;

  async function logout(): Promise<void> {
    const { error } = await supabase.auth.signOut();
    setEditing(null);
    setNotice(
      error === null ? null : { kind: 'error', text: `Logging out failed: ${error.message}` },
    );
  }

  /** Sends a change to the `todos` function; resolves true once it is made. */
  async function change(todoChange: TodoChange): Promise<boolean> {
    setBusy(true);
    setNotice(null);
    try {
      const result = await changeTodo(supabase, todoChange);
      if (result === 'denied') {
        setNotice({
          kind: 'denied',
          text: `Permit denied: ${session?.user.email ?? 'you'} may not ${todoChange.action} to-dos.`,
        });
        return false;
      }
      setTodoList(await fetchTodos());
      return true;
    } catch (error) {
      setNotice({ kind: 'error', text: message(error) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function createTodo(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (newTodo.trim() === '') return;
    if (await change({ action: 'create', todo: newTodo })) setNewTodo('');
  }

  async function saveChanges(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (editing === null || editing.text.trim() === '') return;
    if (await change({ action: 'update', id: editing.id, todo: editing.text })) setEditing(null);
  }

  const email = session?.user.email ?? '';
  return (
    <main className="main-container">
      <header className="header">
        <span className="logo">TODO ORG</span>
        {session === null ? (
          <Link className="auth-ops" to="/auth">
            sign in
          </Link>
        ) : (
          <div className="row">
            <span className="rounded email" title={email}>
              {email.slice(0, 2)}
            </span>
            <span className="user-email">{email}</span>
            <button className="auth-ops" type="button" onClick={() => void logout()}>
              Logout
            </button>
          </div>
        )}
      </header>

      {session === null ? (
        <p className="hint">Sign in to add and change to-dos. Anyone can read them.</p>
      ) : (
        <>
          <p className="permissions" aria-live="polite">
            Permit allows you to:
            {permissions === null
              ? ' …'
              : CHECKED_ACTIONS.map((action) => (
                  <span
                    key={action}
                    className={permissions[action] ? 'chip allowed' : 'chip denied'}
                    data-testid={`can-${action}`}
                  >
                    {permissions[action] ? '✓' : '✗'} {action}
                  </span>
                ))}
          </p>
          <form className="input-container" onSubmit={(event) => void createTodo(event)}>
            <input
              type="text"
              className="textbox"
              placeholder="ENTER TODO ITEM"
              aria-label="New to-do"
              maxLength={200}
              value={newTodo}
              onChange={(event) => setNewTodo(event.target.value)}
            />
            <button className="create-btn" type="submit" aria-label="Create to-do" disabled={busy}>
              +
            </button>
          </form>
        </>
      )}

      {notice === null ? null : (
        <p className={`notice ${notice.kind}`} role="alert">
          {notice.text}
        </p>
      )}

      <section className="todoList">
        {todoList.map((todo) => (
          <article className="todos" key={todo.id} data-testid="todo">
            <div className="row">
              <input
                type="checkbox"
                aria-label={`Mark "${todo.todo}" as ${todo.isdone ? 'not done' : 'done'}`}
                checked={todo.isdone}
                disabled={session === null || busy}
                onChange={() =>
                  void change({ action: 'update', id: todo.id, isdone: !todo.isdone })
                }
              />
              {editing?.id === todo.id ? (
                <form className="todo-data" onSubmit={(event) => void saveChanges(event)}>
                  <input
                    type="text"
                    aria-label="Edit to-do"
                    maxLength={200}
                    value={editing.text}
                    onChange={(event) => setEditing({ id: todo.id, text: event.target.value })}
                  />{' '}
                  <button className="todo-ops" type="submit" disabled={busy}>
                    done
                  </button>
                </form>
              ) : (
                <span className={todo.isdone ? 'todo-data done' : 'todo-data'}>{todo.todo}</span>
              )}
            </div>
            <div className="row-todo-ops">
              <span className="todo-date">{todo.created_at.slice(0, 10)}</span>
              {session === null ? null : (
                <div className="row">
                  {todo.isdone ? null : (
                    <button
                      className="todo-ops"
                      type="button"
                      onClick={() => setEditing({ id: todo.id, text: todo.todo })}
                    >
                      Edit
                    </button>
                  )}
                  <button
                    className="todo-ops"
                    type="button"
                    disabled={busy}
                    onClick={() => void change({ action: 'delete', id: todo.id })}
                  >
                    Delete
                  </button>
                </div>
              )}
            </div>
          </article>
        ))}
      </section>
      {todoList.length === 0 ? <p className="hint">No to-dos yet.</p> : null}
    </main>
  );
}
