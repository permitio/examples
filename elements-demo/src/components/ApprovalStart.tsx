'use client';

import { useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { Source } from '@/components/Source';

const answer = z.object({ resourceInstanceKey: z.string() });

async function prepareApproval(jwt: string, tenant: string): Promise<string> {
  const response = await fetch('/api/approvals', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tenant }),
  });
  if (!response.ok) throw new Error(`The approval failed with HTTP ${response.status}`);
  return answer.parse(await response.json()).resourceInstanceKey;
}

/** The operation that needs an approval. The element can open once the server has prepared it. */
export function ApprovalStart({
  jwt,
  tenant,
  onPrepared,
}: {
  /** The signed-in user's JWT, or undefined before the login. */
  jwt: string | undefined;
  tenant: string;
  onPrepared: (resourceInstanceKey: string) => void;
}) {
  const [error, setError] = useState<string>();
  const start = () => {
    if (jwt === undefined) return;
    setError(undefined);
    prepareApproval(jwt, tenant).then(onPrepared, (reason: unknown) => setError(String(reason)));
  };
  return (
    <>
      <Source of="approvals" />
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <Button onClick={start} disabled={jwt === undefined}>
          Delete a document
        </Button>
        This needs an approval, so the app&apos;s server prepares one and names its reviewer.
      </div>
      {error === undefined ? null : <Notice tone="error">{error}</Notice>}
    </>
  );
}
