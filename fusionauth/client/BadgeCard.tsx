import { useState } from 'react';
import { type Action, type Decision, fetchGpgKey } from '@/api';

type CardState =
  | { kind: 'closed'; notice?: string; error?: string }
  | { kind: 'checking' }
  | { kind: 'open'; gpg: 'checking' | 'allowed' | 'denied' };

const HOBBIES = ['Videography', 'Coding', 'Photography', 'Fishing', 'Snowboarding'];

/**
 * The `card` resource. "Learn more" asks Permit for `view-personal-info`; when that is granted, the
 * card opens and asks for `view-gpg-key`, which decides whether the "Copy GPG key" button shows.
 */
export function BadgeCard({ ask }: { ask: (action: Action) => Promise<Decision> }) {
  const [state, setState] = useState<CardState>({ kind: 'closed' });

  async function learnMore() {
    setState({ kind: 'checking' });
    const info = await ask('view-personal-info');
    if (info.kind === 'denied') {
      setState({ kind: 'closed', notice: '403: You are not permitted to view this card.' });
      return;
    }
    if (info.kind === 'error') {
      setState({ kind: 'closed', error: info.message });
      return;
    }
    setState({ kind: 'open', gpg: 'checking' });
    const gpg = await ask('view-gpg-key');
    setState({ kind: 'open', gpg: gpg.kind === 'permitted' ? 'allowed' : 'denied' });
  }

  const open = state.kind === 'open';
  return (
    <article className={`badge ${open ? 'badge-open' : ''}`} aria-label="Profile card">
      <div className="badge-slot" aria-hidden="true" />
      <div className="badge-head">
        <div className="avatar" aria-hidden="true">
          RV
        </div>
        <div>
          <p className="badge-kicker">Resource · card</p>
          <h2 className="badge-name">Rowan Vale</h2>
          <p className="muted">rowan@example.com · Developer Advocate</p>
        </div>
      </div>

      {state.kind === 'closed' && state.notice !== undefined && (
        <p className="notice notice-denied" role="alert">
          {state.notice}
        </p>
      )}
      {state.kind === 'closed' && state.error !== undefined && (
        <p className="notice notice-error" role="alert">
          {state.error}
        </p>
      )}

      {open ? (
        <div className="badge-body">
          <dl className="facts">
            <div>
              <dt>Country</dt>
              <dd>United Kingdom</dd>
            </div>
            <div>
              <dt>About</dt>
              <dd>Creator, engineer and developer advocate</dd>
            </div>
          </dl>
          <p className="facts-label">Hobbies</p>
          <ul className="chips">
            {HOBBIES.map((hobby) => (
              <li key={hobby}>{hobby}</li>
            ))}
          </ul>
          {state.gpg === 'allowed' && <CopyGpgKey />}
          {state.gpg === 'denied' && (
            <p className="muted small">Your role may not view the GPG key.</p>
          )}
          <button
            className="button button-ghost"
            type="button"
            onClick={() => setState({ kind: 'closed' })}
          >
            Back to profile
          </button>
        </div>
      ) : (
        <button
          className="button button-primary"
          type="button"
          onClick={learnMore}
          disabled={state.kind === 'checking'}
        >
          {state.kind === 'checking' ? 'Asking Permit…' : 'Learn more'}
        </button>
      )}
    </article>
  );
}

function CopyGpgKey() {
  const [result, setResult] = useState<{ key: string; copied: boolean } | { error: string }>();

  async function copy() {
    try {
      const key = await fetchGpgKey();
      let copied = true;
      try {
        await navigator.clipboard.writeText(key);
      } catch {
        // The clipboard needs a secure context or the user's permission; the key still shows.
        copied = false;
      }
      setResult({ key, copied });
    } catch (err) {
      setResult({ error: err instanceof Error ? err.message : String(err) });
    }
  }

  return (
    <div className="gpg">
      <button className="button button-accent" type="button" onClick={copy}>
        Copy GPG key
      </button>
      {result !== undefined && 'key' in result && (
        <p className="gpg-key">
          <code>{result.key}</code>
          <span className="muted small">{result.copied ? 'Copied.' : 'Copy it from here.'}</span>
        </p>
      )}
      {result !== undefined && 'error' in result && (
        <p className="notice notice-error" role="alert">
          {result.error}
        </p>
      )}
    </div>
  );
}
