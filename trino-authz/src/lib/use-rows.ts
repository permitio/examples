'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '@/lib/client';

export type Loaded<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'denied'; reason: string }
  | { state: 'failed'; reason: string };

export type Rows<T> = Loaded<T[]>;

async function settle<A, T>(arg: A, load: (arg: A) => Promise<T>): Promise<Loaded<T>> {
  try {
    return { state: 'ready', value: await load(arg) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      return { state: 'denied', reason: error.details ?? error.message };
    }
    return { state: 'failed', reason: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Loads `load(arg)` whenever `arg` changes or `reload` is called, and tells a Trino deny (403)
 * apart from other failures. `load` must be stable (a module-level function).
 */
export function useLoaded<A extends string, T>(
  arg: A | null,
  load: (arg: A) => Promise<T>,
): { loaded: Loaded<T>; reload: () => void } {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ key: string; loaded: Loaded<T> } | null>(null);
  const key = `${arg ?? ''}#${version}`;

  useEffect(() => {
    if (arg === null) return undefined;
    let current = true;
    void settle(arg, load).then((loaded) => {
      if (current) setResult({ key, loaded });
    });
    return () => {
      current = false;
    };
  }, [arg, load, key]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const loaded: Loaded<T> = result?.key === key ? result.loaded : { state: 'loading' };
  return { loaded, reload };
}
