import type { ReactNode } from 'react';

export function Notice({ tone, children }: { tone: 'warning' | 'error'; children: ReactNode }) {
  const colors =
    tone === 'warning'
      ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200'
      : 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200';
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-md border p-4 text-sm ${colors}`}
    >
      {children}
    </div>
  );
}
