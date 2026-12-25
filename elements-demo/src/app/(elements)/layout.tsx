import type { ReactNode } from 'react';
import { ElementsSession } from '@/components/ElementsSession';
import { WithElements } from '@/components/WithElements';

/** One login for the three element pages. */
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <WithElements>
      {(context) => <ElementsSession context={context}>{children}</ElementsSession>}
    </WithElements>
  );
}
