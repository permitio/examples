import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Operation } from '#functions/handlers';
import { checkPermission } from '@/lib/permissions';
import { useUser } from '@/lib/use-user';
import { createClient } from '@/utils/supabase/component';

let revision = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Makes every `usePermission` ask again, after something changed the user's roles. */
export function refreshPermissions(): void {
  revision += 1;
  for (const listener of listeners) listener();
}

/**
 * Whether the signed-in user may perform `operation` on the poll, from the checkPermission Edge
 * Function. Null while the answer is on its way. Signed out, or when the check fails, the answer is
 * false: the UI offers an action only when Permit allowed it.
 */
export function usePermission(operation: Operation, pollId: string | undefined): boolean | null {
  const { user } = useUser();
  const userId = user?.id;
  const current = useSyncExternalStore(
    subscribe,
    () => revision,
    () => 0,
  );
  const [answer, setAnswer] = useState<{ key: string; permitted: boolean } | null>(null);
  const key = `${current}/${userId ?? ''}/${operation}/${pollId ?? ''}`;

  useEffect(() => {
    if (userId === undefined || pollId === undefined) return;
    let live = true;
    checkPermission(createClient(), operation, pollId)
      .catch((error: unknown) => {
        console.error('Checking %s on poll %s failed:', operation, pollId, error);
        return false;
      })
      .then((permitted) => {
        if (live) setAnswer({ key, permitted });
      });
    return () => {
      live = false;
    };
  }, [key, userId, operation, pollId]);

  if (userId === undefined || pollId === undefined) return false;
  return answer?.key === key ? answer.permitted : null;
}
