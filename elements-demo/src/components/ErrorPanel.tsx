import type { ApproveError } from '@permitio/permit-js';
import { Notice } from '@/components/Notice';
import { adviceFor } from '@/elements/errors';

function asText(detail: unknown): string {
  return typeof detail === 'string' ? detail : JSON.stringify(detail);
}

/** What went wrong, for a developer: the fields of an error of the Elements SDK, and what to do. */
export function ErrorPanel({ error }: { error: unknown }) {
  // Only approve() gives a detail. An error of the app itself has no code either.
  const { code, status, detail, message = String(error) } = error as Partial<ApproveError>;
  const fields = [
    ['Code', code],
    ['Status', status],
    ['Message', message],
    ['Detail', detail === undefined ? undefined : asText(detail)],
    ['What to do', code === undefined ? undefined : adviceFor(code)],
  ] as const;
  return (
    <Notice tone="error">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {fields.map(([name, value]) =>
          value === undefined ? null : (
            <div key={name} className="contents">
              <dt className="font-medium">{name}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ),
        )}
      </dl>
    </Notice>
  );
}
