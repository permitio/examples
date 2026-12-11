import { useEffect, useState } from 'react';
import { type Action, checkPermission, type Decision, fetchUser, type User } from '@/api';
import { BadgeCard } from '@/BadgeCard';

/** One line of the decision log: an action the page asked Permit about, and the answer. */
export interface LogEntry {
  id: number;
  action: Action;
  decision: Decision;
  at: string;
}

type Session =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; user: User | null };

export function App() {
  const [session, setSession] = useState<Session>({ kind: 'loading' });
  const [log, setLog] = useState<LogEntry[]>([]);

  useEffect(() => {
    let current = true;
    fetchUser().then(
      (user) => current && setSession({ kind: 'ready', user }),
      (err: unknown) =>
        current &&
        setSession({ kind: 'error', message: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      current = false;
    };
  }, []);

  async function ask(action: Action): Promise<Decision> {
    const decision = await checkPermission(action);
    const at = new Date().toLocaleTimeString([], { hour12: false });
    setLog((entries) => [{ id: entries.length + 1, action, decision, at }, ...entries]);
    return decision;
  }

  const user = session.kind === 'ready' ? session.user : null;

  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" href="/">
          <span className="brand-mark" aria-hidden="true" />
          <span>
            FusionAuth <em>×</em> Permit
          </span>
        </a>
        <div className="who">
          {user === null ? (
            <span className="muted">Not signed in</span>
          ) : (
            <span>
              Signed in as <strong>{user.email}</strong>
            </span>
          )}
          <a className="button button-ghost" href={user === null ? '/login' : '/logout'}>
            {user === null ? 'Sign in' : 'Sign out'}
          </a>
        </div>
      </header>

      <main className="stage">
        {session.kind === 'loading' && <p className="muted">Checking your session…</p>}
        {session.kind === 'error' && (
          <p className="notice notice-error" role="alert">
            Could not reach the app: {session.message}
          </p>
        )}
        {session.kind === 'ready' && user === null && <SignedOut />}
        {session.kind === 'ready' && user !== null && (
          <div className="grid">
            <BadgeCard ask={ask} />
            <DecisionLog entries={log} />
          </div>
        )}
      </main>

      <footer className="footer muted">
        FusionAuth signs users in. A webhook adds each new user to Permit with a role. Permit's PDP
        decides what the card shows.
      </footer>
    </div>
  );
}

function SignedOut() {
  return (
    <section className="intro">
      <p className="eyebrow">Access control demo</p>
      <h1>
        Who may read <span className="accent">the card?</span>
      </h1>
      <p className="lede">
        Sign in through FusionAuth. Permit gives <code>@fusionauth.io</code> and{' '}
        <code>@permit.io</code> addresses the <code>friend</code> role and every other address the{' '}
        <code>stranger</code> role, then decides which parts of the card each one may see.
      </p>
      <a className="button button-primary" href="/login">
        Sign in with FusionAuth
      </a>
      <dl className="accounts">
        <div>
          <dt>friend</dt>
          <dd>demo.friend@permit.io</dd>
        </div>
        <div>
          <dt>stranger</dt>
          <dd>demo.stranger@example.com</dd>
        </div>
      </dl>
      <p className="muted small">
        Both demo accounts use the password from <code>DEMO_USER_PASSWORD</code> in{' '}
        <code>.env</code>. You can also create an account on FusionAuth's login page.
      </p>
    </section>
  );
}

function DecisionLog({ entries }: { entries: readonly LogEntry[] }) {
  return (
    <section className="log" aria-label="Permit decisions">
      <h2>Decision log</h2>
      {entries.length === 0 ? (
        <p className="muted small">Each check the card asks Permit about appears here.</p>
      ) : (
        <ol>
          {entries.map((entry) => (
            <li key={entry.id} className={`stamp stamp-${entry.decision.kind}`}>
              <span className="stamp-time">{entry.at}</span>
              <code>{entry.action}</code>
              <span className="stamp-verdict">
                {entry.decision.kind === 'permitted'
                  ? 'Granted'
                  : entry.decision.kind === 'denied'
                    ? 'Denied'
                    : 'Error'}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
