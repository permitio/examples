'use client';

import { useTheme } from 'next-themes';
import { useState } from 'react';
import { ApprovalStart } from '@/components/ApprovalStart';
import { useElementsSession } from '@/components/ElementsSession';
import { EmbedPicker } from '@/components/Pickers';
import { Source } from '@/components/Source';
import { Step } from '@/components/Step';
import { ElementIframe } from '@/elements/ElementIframe';
import { MountedElement } from '@/elements/MountedElement';
import { PAGES, type PageKey } from '@/lib/pages';
import { shownElement } from '@/lib/shown-element';

/** The third step of an element page: the element, in the colours of the page. */
export function ElementStep({ page }: { page: PageKey }) {
  const { resolvedTheme } = useTheme();
  const { selection, state, jwt, envId, deployment } = useElementsSession();
  const { title } = PAGES[page];
  const isApproval = page === 'operationApproval';
  // An approval is for the user and tenant it was prepared for.
  const requester = `${selection.user} ${selection.tenant}`;
  const [approval, setApproval] = useState<{ key: string; requester: string }>();
  const approvalKey = approval?.requester === requester ? approval.key : undefined;
  const isLoggedIn = state.status === 'ready';
  const Element = selection.embed === 'mount' ? MountedElement : ElementIframe;
  return (
    <Step
      number={3}
      title={`Show the ${title} element`}
      description="Call it after login() has resolved, once for each element. darkMode follows the page's theme."
    >
      <EmbedPicker />
      <Source of="shownElement" />
      <Source of={selection.embed} />
      {isApproval ? (
        <ApprovalStart
          key={requester}
          jwt={isLoggedIn ? jwt : undefined}
          tenant={selection.tenant}
          onPrepared={(key) => setApproval({ key, requester })}
        />
      ) : null}
      <div className="h-[600px] overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
        {isLoggedIn && (!isApproval || approvalKey !== undefined) ? (
          <Element
            title={title}
            {...shownElement(page, selection, approvalKey)}
            envId={envId}
            darkMode={resolvedTheme === 'dark'}
            deployment={deployment}
          />
        ) : (
          <p className="flex size-full items-center justify-center text-sm text-zinc-500">
            {isApproval
              ? 'The element loads once the user is logged in and has started the operation.'
              : 'The element loads once the user is logged in.'}
          </p>
        )}
      </div>
    </Step>
  );
}
