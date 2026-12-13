import { type FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { createUser } from '@/lib/functions';
import { supabase } from '@/lib/supabase';

type Tab = 'signin' | 'signup';

/**
 * Sign-up and sign-in with Supabase Auth (email and password). After a sign-up, the createUser Edge
 * Function adds the new user to Permit with the Employee role.
 */
export default function Auth() {
  const [activeTab, setActiveTab] = useState<Tab>('signup');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      if (data.session !== null) void navigate('/');
    });
  }, [navigate]);

  async function signup(email: string, password: string): Promise<void> {
    const { data, error: signUpError } = await supabase.auth.signUp({ email, password });
    if (signUpError !== null) throw signUpError;
    if (data.session === null) {
      throw new Error('Supabase returned no session. Turn off email confirmations.');
    }
    await createUser(supabase);
  }

  async function signin(email: string, password: string): Promise<void> {
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError !== null) throw signInError;
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '');
    const password = String(form.get('password') ?? '');
    setBusy(true);
    setError(null);
    try {
      await (activeTab === 'signup' ? signup(email, password) : signin(email, password));
      await navigate('/');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  function switchTo(tab: Tab): void {
    setActiveTab(tab);
    setError(null);
  }

  const label = activeTab === 'signup' ? 'Sign up' : 'Sign in';
  return (
    <section className="auth-container">
      <Link className="back-link" to="/">
        ← TODO ORG
      </Link>
      <section className="switch-auth">
        <div className="sign-option" role="tablist">
          {(['signin', 'signup'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              className={activeTab === tab ? 'sign-tab active' : 'sign-tab'}
              onClick={() => switchTo(tab)}
            >
              {tab === 'signup' ? 'sign up' : 'sign in'}
            </button>
          ))}
        </div>
        <form className="sign-box" onSubmit={(event) => void submit(event)}>
          <input
            className="email-box"
            name="email"
            type="email"
            placeholder="email"
            aria-label="Email"
            autoComplete="email"
            required
          />
          <input
            className="password-box"
            name="password"
            type="password"
            placeholder="password (8 characters or more)"
            aria-label="Password"
            autoComplete={activeTab === 'signup' ? 'new-password' : 'current-password'}
            minLength={8}
            required
          />
          <button className="submit-btn" type="submit" disabled={busy}>
            {busy ? `${label}…` : label}
          </button>
          <button
            className="sign-anchor"
            type="button"
            onClick={() => switchTo(activeTab === 'signup' ? 'signin' : 'signup')}
          >
            {activeTab === 'signup'
              ? 'already have an account? sign in'
              : "don't have an account? sign up"}
          </button>
          {error === null ? null : (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
        </form>
      </section>
    </section>
  );
}
