'use client';

import { createMongoAbility } from '@casl/ability';
import { AbilityProvider } from '@casl/react';
import { Permit } from 'permit-fe-sdk';
import { createContext, type ReactNode, use, useEffect, useState } from 'react';
import { useUserContext } from '@/contexts/UserContext';

/** The pilot-group features the dashboard shows or hides. */
const FEATURES = [
  { action: 'view', resource: 'benefits_pg' },
  { action: 'view', resource: 'alt_medicine_pg' },
];

const PermissionsErrorContext = createContext('');

/** Why the pilot-group answers could not load, or '' while they load and once they have. */
export function usePermissionsError(): string {
  return use(PermissionsErrorContext);
}

/**
 * Asks Permit, once per signed-in member, which pilot-group features they may see, and provides the
 * answers as a CASL ability for `<Can>` (from `@casl/react`).
 */
export function PermissionsProvider({ children }: { children: ReactNode }) {
  const userId = useUserContext().loggedInUser?.id;
  return (
    <MemberPermissions key={userId} userId={userId}>
      {children}
    </MemberPermissions>
  );
}

function MemberPermissions({
  children,
  userId,
}: {
  children: ReactNode;
  userId: string | undefined;
}) {
  const [ability] = useState(() => createMongoAbility());
  const [error, setError] = useState('');

  useEffect(() => {
    if (userId === undefined) return undefined;
    let active = true;
    const permit = Permit({ loggedInUser: userId, backendUrl: '/api/permissions' });
    // Permit check: POST /api/permissions runs one bulk check for every feature.
    permit.loadLocalStateBulk(FEATURES).then(
      () => {
        if (active) ability.update(permit.getCaslJson());
      },
      (cause: unknown) => {
        if (!active) return;
        console.error('Could not load permissions from /api/permissions', cause);
        setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [ability, userId]);

  return (
    <PermissionsErrorContext value={error}>
      <AbilityProvider value={ability}>{children}</AbilityProvider>
    </PermissionsErrorContext>
  );
}
