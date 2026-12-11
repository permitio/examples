import { LoaderCircleIcon, ShieldXIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Rows } from '@/lib/use-rows';

/** The body of a table panel: a spinner, Trino's deny, an error, or the rows. */
export function RowsState<T>({
  rows,
  what,
  children,
}: {
  rows: Rows<T>;
  what: string;
  children: (rows: T[]) => ReactNode;
}) {
  switch (rows.state) {
    case 'loading':
      return (
        <div className="flex justify-center py-12 text-muted-foreground">
          <LoaderCircleIcon className="size-6 animate-spin" aria-label="Loading" />
        </div>
      );
    case 'denied':
      return (
        <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
          <ShieldXIcon className="size-8 text-amber-600" />
          <p className="font-medium">Trino denied this query</p>
          <p className="max-w-md font-mono text-xs break-words text-muted-foreground">
            {rows.reason}
          </p>
        </div>
      );
    case 'failed':
      return <p className="px-6 py-12 text-center text-sm text-rose-700">{rows.reason}</p>;
    case 'ready':
      return rows.value.length === 0 ? (
        <p className="px-6 py-12 text-center text-sm text-muted-foreground">No {what} visible.</p>
      ) : (
        children(rows.value)
      );
  }
}
