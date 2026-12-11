import Head from 'next/head';
import { useState } from 'react';
import { redirectToAuth } from 'supertokens-auth-react';
import { SessionAuth, signOut, useSessionContext } from 'supertokens-auth-react/recipe/session';
import { checkPermission, fetchGpgKey } from '#lib/client';

const HOBBIES = ['Videography', 'Coding', 'Photography', 'Fishing', 'Snowboarding'];

export default function Demo() {
  return (
    <SessionAuth>
      <ProtectedDemoPage />
    </SessionAuth>
  );
}

/** Only rendered with a valid session: `SessionAuth` sends everyone else to /auth. */
function ProtectedDemoPage() {
  const session = useSessionContext();
  const [expanded, setExpanded] = useState(false);
  const [canViewKey, setCanViewKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const learnMore = async () => {
    setBusy(true);
    setError(null);
    try {
      const info = await checkPermission('view-personal-info');
      if (info.kind === 'denied') {
        setError('403: You are Unauthorized to do this!');
        return;
      }
      if (info.kind === 'error') {
        setError(info.message);
        return;
      }
      const key = await checkPermission('view-gpg-key');
      if (key.kind === 'error') setError(key.message);
      setCanViewKey(key.kind === 'allowed');
      setExpanded(true);
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    await signOut();
    await redirectToAuth();
  };

  return (
    <main className="page">
      <Head>
        <title>SuperTokens x Permit</title>
      </Head>
      {session.loading ? null : (
        <p className="signed-in">
          Signed in as <code>{session.userId}</code>
        </p>
      )}
      {error === null ? null : (
        <div className="notice" role="alert">
          <span>{error}</span>
          <button type="button" className="close" aria-label="Close" onClick={() => setError(null)}>
            ×
          </button>
        </div>
      )}

      <article className="card">
        <div className="avatar" aria-hidden="true">
          AE
        </div>
        <h2 className="name">Alex Example</h2>
        <p className="muted">alex@example.com • Developer Advocate</p>

        {expanded ? (
          <>
            <section className="section">
              <p className="muted">Engineer and developer advocate, based in the United Kingdom.</p>
              <h3 className="label">Hobbies</h3>
              <ul className="badges">
                {HOBBIES.map((hobby) => (
                  <li key={hobby} className="badge">
                    {hobby}
                  </li>
                ))}
              </ul>
            </section>
            {canViewKey ? <CopyGpgKey /> : null}
            <button type="button" className="button" onClick={() => setExpanded(false)}>
              Back to Profile
            </button>
          </>
        ) : (
          <button type="button" className="button" disabled={busy} onClick={learnMore}>
            Learn more
          </button>
        )}
      </article>

      <button type="button" className="button danger" onClick={logout}>
        Logout
      </button>
    </main>
  );
}

/** Shown only when Permit allows `view-gpg-key`; the API route checks again before answering. */
function CopyGpgKey() {
  const [state, setState] = useState<{ key?: string; status?: string }>({});

  const copy = async () => {
    const result = await fetchGpgKey();
    if ('error' in result) {
      setState({ status: result.error });
      return;
    }
    try {
      await navigator.clipboard.writeText(result.key);
      setState({ key: result.key, status: 'Key copied successfully.' });
    } catch {
      setState({
        key: result.key,
        status: 'Copy the key below; the browser blocked the clipboard.',
      });
    }
  };

  return (
    <div className="gpg">
      <button type="button" className="button light" onClick={copy}>
        Copy GPG Key
      </button>
      {state.status === undefined ? null : <p className="muted">{state.status}</p>}
      {state.key === undefined ? null : <code className="key">{state.key}</code>}
    </div>
  );
}
