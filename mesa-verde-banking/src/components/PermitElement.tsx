'use client';

import permit, { type ElementOptions, type ElementsError } from '@permitio/permit-js';
import { Alert, Spin } from 'antd';
import { useEffect, useState } from 'react';
import { useAccount } from '@/components/AccountContext';
import type { ElementKey } from '@/lib/elements';

/**
 * One Permit Element in an iframe. It first logs the user in to Elements for the account, with the
 * Elements SDK's cookie login through the app's elements-login route, so the element acts as that
 * user in that tenant. The login replaces the session of the account that was open before. The app
 * shows one element at a time, so each one can log in for itself.
 */
export function PermitElement({
  element,
  tenant,
  title,
  options,
}: {
  element: ElementKey;
  tenant: string;
  title: string;
  options?: Pick<ElementOptions, 'tenantKey' | 'resourceInstanceKey'>;
}) {
  const { elements } = useAccount();
  const [login, setLogin] = useState<{ tenant: string; error?: ElementsError } | null>(null);

  useEffect(() => {
    if (elements === null) return undefined;
    let cancelled = false;
    permit.elements
      .login({ loginUrl: '/account/api/elements-login', tenant, ...elements.deployment })
      .then(
        () => {
          if (!cancelled) setLogin({ tenant });
        },
        (error: ElementsError) => {
          if (!cancelled) setLogin({ tenant, error });
        },
      );
    return () => {
      cancelled = true;
      // The session can be another account's until the next login is done.
      setLogin(null);
    };
  }, [elements, tenant]);

  if (elements === null) {
    return (
      <Alert
        type="warning"
        title="Permit Elements are not available"
        description="The app could not read the environment id from Permit. The rest of the app works without them."
      />
    );
  }
  if (login?.tenant !== tenant) return <Spin />;
  if (login.error !== undefined) {
    return (
      <Alert type="error" title="Permit Elements did not load" description={login.error.message} />
    );
  }
  const { envId, deployment } = elements;
  return (
    <iframe
      title={title}
      src={permit.elements.elementUrl({ element, envId, ...deployment, ...options })}
      className="h-full w-full border-0"
    />
  );
}
