import { useEffect, useState } from 'react';
import { useRouteLoaderData } from 'react-router';
import { CHECKS, permissionKey, type Permissions } from '~/permissions';
import type { loader as rootLoader } from '~/root';

/**
 * Asks the permission service (server/server.ts) about every check in one `POST /bulk` request, and
 * returns the answers keyed `action:resource`. Throws when the service fails or answers something
 * other than one boolean per check.
 */
export async function fetchPermissions(
  permissionsUrl: string,
  userId: string,
  signal?: AbortSignal,
): Promise<Permissions> {
  const response = await fetch(`${permissionsUrl}/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user: userId, resourcesAndActions: CHECKS }),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new Error(`the permission service answered ${response.status}`);
  }
  const data: unknown = await response.json();
  if (
    !Array.isArray(data) ||
    data.length !== CHECKS.length ||
    !data.every((permitted) => typeof permitted === 'boolean')
  ) {
    throw new Error('the permission service did not answer one boolean per check');
  }
  return Object.fromEntries(
    CHECKS.map((check, index) => [permissionKey(check), data[index] === true]),
  );
}

interface Result {
  userId: string;
  permissions: Permissions;
  error: string | null;
}

/**
 * The current user's permissions, fetched once per user. Until they arrive, `isLoading` is true and
 * every permission is missing (falsy), so nothing protected renders early.
 */
export function usePermissions(userId: string | undefined) {
  const permissionsUrl = useRouteLoaderData<typeof rootLoader>('root')?.permissionsUrl;
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!userId || !permissionsUrl) return undefined;
    // Switching users aborts the request for the previous one, so its answer can't land late.
    const controller = new AbortController();
    fetchPermissions(permissionsUrl, userId, controller.signal).then(
      (permissions) => setResult({ userId, permissions, error: null }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const reason = error instanceof Error ? error.message : String(error);
        console.error(`Could not fetch the permissions of ${userId}: ${reason}`);
        setResult({ userId, permissions: {}, error: `Could not fetch permissions: ${reason}` });
      },
    );
    return () => controller.abort();
  }, [permissionsUrl, userId]);

  if (!userId) return { permissions: {}, isLoading: false, error: 'User ID not provided' };
  const current = result?.userId === userId ? result : null;
  return {
    permissions: current?.permissions ?? {},
    isLoading: current === null,
    error: current?.error ?? null,
  };
}
