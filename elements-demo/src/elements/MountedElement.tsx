'use client';

import permit, { type DeploymentOptions, type ElementOptions } from '@permitio/permit-js';
import { useEffect, useRef } from 'react';

export interface ElementProps extends Omit<ElementOptions, keyof DeploymentOptions> {
  title: string;
  /** The same object on every render, because a new one mounts the element again. */
  deployment: DeploymentOptions;
}

/** Shows an element. Render it after `login()` has resolved, once for each element. */
export function MountedElement(props: ElementProps) {
  const { title, element, envId, darkMode, deployment } = props;
  const { tenantKey, resourceKey, resourceInstanceKey } = props;
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (container.current === null) return undefined;
    const { iframe, unmount } = permit.elements.mount(container.current, {
      element,
      envId,
      darkMode,
      tenantKey,
      resourceKey,
      resourceInstanceKey,
      ...deployment,
    });
    iframe.title = title;
    return unmount;
  }, [title, element, envId, darkMode, tenantKey, resourceKey, resourceInstanceKey, deployment]);
  return <div ref={container} style={{ height: 600 }} />;
}
