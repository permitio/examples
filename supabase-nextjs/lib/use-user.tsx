import type { User } from '@supabase/supabase-js';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { createClient } from '@/utils/supabase/component';

interface UserState {
  user: User | null;
  /** True until Supabase has reported the stored session (its INITIAL_SESSION event). */
  loading: boolean;
}

const UserContext = createContext<UserState>({ user: null, loading: true });

/**
 * Keeps the signed-in Supabase user current with one `onAuthStateChange` subscription, for every
 * component under it.
 */
export function UserProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<UserState>({ user: null, loading: true });

  useEffect(() => {
    const { data } = createClient().auth.onAuthStateChange((_event, session) => {
      setState({ user: session?.user ?? null, loading: false });
    });
    return () => data.subscription.unsubscribe();
  }, []);

  return <UserContext value={state}>{children}</UserContext>;
}

/** The signed-in Supabase user, or null, and whether the session is still loading. */
export function useUser(): UserState {
  return useContext(UserContext);
}
