import { createContext, type ReactNode, use, useState } from 'react';
import { DEMO_USERS, type DemoUser } from '#shared/demo';

const STORAGE_KEY = 'document-manager-user';

interface UserContextValue {
  user: DemoUser;
  setUser: (key: string) => void;
}

const UserContext = createContext<UserContextValue | null>(null);

function initialUser(): DemoUser {
  const saved = localStorage.getItem(STORAGE_KEY);
  const first = DEMO_USERS[0];
  if (first === undefined) throw new Error('shared/demo.ts lists no demo users');
  return DEMO_USERS.find((user) => user.key === saved) ?? first;
}

/**
 * The current demo user, picked in the header. It stands in for the original demo's Clerk sign-in:
 * in a real app, `useUser()` would come from your authentication library.
 */
export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setCurrent] = useState(initialUser);
  const setUser = (key: string) => {
    const next = DEMO_USERS.find((candidate) => candidate.key === key);
    if (next === undefined) return;
    localStorage.setItem(STORAGE_KEY, next.key);
    setCurrent(next);
  };
  return <UserContext value={{ user, setUser }}>{children}</UserContext>;
}

export function useUser(): UserContextValue {
  const value = use(UserContext);
  if (value === null) throw new Error('useUser() needs a <UserProvider> above it');
  return value;
}
