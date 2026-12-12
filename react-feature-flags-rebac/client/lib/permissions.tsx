import { AbilityProvider } from '@casl/react';
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { ability, getAbility } from '@/lib/permit';
import { useUser } from '@/lib/user';

interface PermissionsContextValue {
  /** True once the current user's permissions have loaded. */
  permissionsLoaded: boolean;
  error: string | undefined;
  /** Loads the current user's permissions again, with the flags of these documents. */
  reload: (documentIds?: readonly string[]) => Promise<void>;
}

const PermissionsContext = createContext<PermissionsContextValue | null>(null);

/**
 * Loads the current user's feature flags when the user changes, and provides them to `<Can>`
 * through CASL's AbilityProvider.
 */
export function PermissionsProvider({ children }: { children: ReactNode }) {
  const { user } = useUser();
  const [loadedFor, setLoadedFor] = useState<string>();
  const [error, setError] = useState<string>();
  // permit-fe-sdk keeps one set of answers for the whole page, so loads run one at a time.
  const queue = useRef(Promise.resolve());
  const currentUser = useRef(user.key);
  useEffect(() => {
    currentUser.current = user.key;
  }, [user.key]);

  const reload = useCallback(
    (documentIds: readonly string[] = []) => {
      const load = async () => {
        // A load queued for the previous user must not replace the current user's flags.
        if (user.key !== currentUser.current) return;
        try {
          await getAbility(user.key, documentIds);
          setError(undefined);
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
        setLoadedFor(user.key);
      };
      queue.current = queue.current.then(load, load);
      return queue.current;
    },
    [user.key],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const value = { permissionsLoaded: loadedFor === user.key, error, reload };
  return (
    <AbilityProvider value={ability}>
      <PermissionsContext value={value}>{children}</PermissionsContext>
    </AbilityProvider>
  );
}

export function usePermissions(): PermissionsContextValue {
  const value = use(PermissionsContext);
  if (value === null) throw new Error('usePermissions() needs a <PermissionsProvider> above it');
  return value;
}
