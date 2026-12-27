import { createMongoAbility } from '@casl/ability';
import { AbilityProvider } from '@casl/react';
import type { PermitCheckSchema } from 'permit-fe-sdk';
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type AppAbility, getAbility } from '@/lib/permit';
import { useUser } from '@/lib/user';

interface PermissionsContextValue {
  /** True once the current user's permissions have loaded. */
  permissionsLoaded: boolean;
  permitState: PermitCheckSchema | undefined;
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
  return (
    <UserPermissions key={user.key} userId={user.key}>
      {children}
    </UserPermissions>
  );
}

function UserPermissions({ children, userId }: { children: ReactNode; userId: string }) {
  const [current, setCurrent] = useState<{
    permitState?: PermitCheckSchema;
    error?: string;
  }>();
  const latest = useRef(0);
  const reload = useCallback(
    (documentIds: readonly string[] = []) => {
      const request = ++latest.current;
      return getAbility(userId, documentIds).then(
        (permitState) => {
          if (request === latest.current) setCurrent({ permitState });
        },
        (reason: unknown) => {
          if (request !== latest.current) return;
          const error = reason instanceof Error ? reason.message : String(reason);
          setCurrent({ error });
        },
      );
    },
    [userId],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const permitState = current?.permitState;
  const ability = useMemo(
    () => createMongoAbility<AppAbility>(permitState?.getCaslJson() ?? []),
    [permitState],
  );
  const value = {
    permissionsLoaded: current !== undefined,
    permitState,
    error: current?.error,
    reload,
  };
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
