import { type FormEvent, useState } from 'react';
import { syncUser } from '@/lib/permissions';
import { refreshPermissions } from '@/lib/use-permission';
import { createClient } from '@/utils/supabase/component';

const LogInButton = () => {
  const supabase = createClient();

  const [showModal, setShowModal] = useState(false);
  const [userName, setUserName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLogin, setIsLogin] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function logIn(): Promise<string | null> {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return error === null ? null : error.message;
  }

  // Signs the user up, then adds them to Permit with the `authenticated` role (syncUser). Local
  // Supabase has email confirmation off, so sign-up returns a session the function can use.
  async function signUp(): Promise<string | null> {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { user_name: userName.trim() } },
    });
    if (error !== null) return error.message;
    if (data.session === null) return 'Confirm your email address, then log in.';
    try {
      await syncUser(supabase);
      // Checks made before the sync finished were denied; ask again now the user has the role.
      refreshPermissions();
    } catch (syncError) {
      const reason = syncError instanceof Error ? syncError.message : String(syncError);
      return `Signed up, but adding you to Permit failed: ${reason}`;
    }
    return null;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    const failure = isLogin ? await logIn() : await signUp();
    setBusy(false);
    if (failure === null) setShowModal(false);
    else setError(failure);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setShowModal(true)}
        className="flex items-center gap-2 p-2 bg-gray-800 text-white rounded-md"
      >
        Log In
      </button>

      {showModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-10">
          <dialog
            open
            aria-labelledby="auth-title"
            className="relative m-0 bg-white p-6 rounded-lg max-w-sm w-full"
          >
            <h2 id="auth-title" className="text-xl font-bold mb-4">
              {isLogin ? 'Log In' : 'Sign Up'}
            </h2>

            <form onSubmit={handleSubmit} className="space-y-4">
              {!isLogin && (
                <label className="block text-sm font-medium">
                  Username
                  <input
                    type="text"
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                    className="mt-1 w-full p-2 border rounded font-normal"
                    required
                  />
                </label>
              )}

              <label className="block text-sm font-medium">
                Email
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full p-2 border rounded font-normal"
                  autoComplete="email"
                  required
                />
              </label>

              <label className="block text-sm font-medium">
                Password
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full p-2 border rounded font-normal"
                  autoComplete={isLogin ? 'current-password' : 'new-password'}
                  minLength={8}
                  required
                />
              </label>

              {error !== '' && (
                <p role="alert" className="text-red-600 text-sm">
                  {error}
                </p>
              )}

              <div className="flex justify-between items-center">
                <button
                  type="button"
                  onClick={() => {
                    setIsLogin(!isLogin);
                    setError('');
                  }}
                  className="text-sm text-gray-600"
                >
                  {isLogin ? 'Need an account?' : 'Already have an account?'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="bg-gray-800 text-white px-4 py-2 rounded disabled:opacity-50"
                >
                  {isLogin ? 'Log In' : 'Sign Up'}
                </button>
              </div>
            </form>

            <button
              type="button"
              onClick={() => setShowModal(false)}
              aria-label="Close"
              className="absolute top-2 right-2 text-gray-500"
            >
              ✕
            </button>
          </dialog>
        </div>
      )}
    </>
  );
};

export default LogInButton;
