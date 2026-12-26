import type { ReactNode } from 'react';
import { Notice } from '@/components/Notice';
import { loadElementsContext, type ElementsContext } from '@/lib/elements-context';

/** Renders `children` with what the browser needs for the Elements, or says what is missing. */
export async function WithElements({
  children,
}: {
  children: (context: ElementsContext) => ReactNode;
}) {
  const context = await loadElementsContext();
  if (context !== null) return children(context);
  return (
    <Notice tone="error">
      The app could not read the environment id from Permit. Check PERMIT_API_KEY and
      PERMIT_API_URL, and the app log.
    </Notice>
  );
}
