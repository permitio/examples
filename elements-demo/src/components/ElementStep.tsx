'use client';

import { useTheme } from 'next-themes';
import { useElementsSession } from '@/components/ElementsSession';
import { EmbedPicker } from '@/components/Pickers';
import { Source } from '@/components/Source';
import { Step } from '@/components/Step';
import { ElementIframe } from '@/elements/ElementIframe';
import { MountedElement } from '@/elements/MountedElement';
import { PAGES, type PageKey } from '@/lib/pages';

/** The third step of an element page: the element, in the colours of the page. */
export function ElementStep({ page }: { page: PageKey }) {
  const { resolvedTheme } = useTheme();
  const { selection, state, envId, deployment } = useElementsSession();
  const { title, element } = PAGES[page];
  const Element = selection.embed === 'mount' ? MountedElement : ElementIframe;
  return (
    <Step
      number={3}
      title={`Show the ${title} element`}
      description="Call it after login() has resolved, once for each element. darkMode follows the page's theme."
    >
      <EmbedPicker />
      <Source of={selection.embed} />
      <div className="h-[600px] overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
        {state.status === 'ready' ? (
          <Element
            title={title}
            element={element}
            envId={envId}
            darkMode={resolvedTheme === 'dark'}
            // Access Request files its request in this tenant. The other two don't read it.
            tenantKey={page === 'accessRequest' ? selection.tenant : undefined}
            deployment={deployment}
          />
        ) : (
          <p className="flex size-full items-center justify-center text-sm text-zinc-500">
            The element loads once the user is logged in.
          </p>
        )}
      </div>
    </Step>
  );
}
