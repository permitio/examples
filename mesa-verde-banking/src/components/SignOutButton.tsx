'use client';

import permit from '@permitio/permit-js';
import { Button } from 'antd';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import type { ElementsConfig } from '@/lib/api-types';
import { authClient } from '@/lib/auth-client';

/** Ends the Better Auth session and the Permit Elements session. */
export function SignOutButton({ elements }: { elements: ElementsConfig | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const signOut = () => {
    startTransition(async () => {
      const [elementsLogout] = await Promise.allSettled([
        // envId, because after a reload the Elements SDK does not know the session of its earlier
        // login.
        permit.elements.logout(
          elements === null ? undefined : { envId: elements.envId, ...elements.deployment },
        ),
        authClient.signOut(),
      ]);
      if (elementsLogout.status === 'rejected' || !elementsLogout.value) {
        console.warn('Permit did not confirm the end of the Elements session.', elementsLogout);
      }
      router.replace('/');
      router.refresh();
    });
  };

  return (
    <Button type="primary" onClick={signOut} loading={pending}>
      Log out
    </Button>
  );
}
