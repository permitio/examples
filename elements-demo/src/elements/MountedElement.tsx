'use client';

import permit, { type DeploymentOptions } from '@permitio/permit-js';
import { useEffect, useRef } from 'react';

export interface ElementProps {
  title: string;
  element: string;
  envId: string;
  darkMode: boolean;
  tenantKey: string | undefined;
  /** The same object on every render, because a new one mounts the element again. */
  deployment: DeploymentOptions;
}

/** Shows an element. Render it after `login()` has resolved, once for each element. */
export function MountedElement(props: ElementProps) {
  const { title, element, envId, darkMode, tenantKey, deployment } = props;
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (container.current === null) return undefined;
    const { iframe, unmount } = permit.elements.mount(container.current, {
      element,
      envId,
      darkMode,
      tenantKey,
      ...deployment,
    });
    iframe.title = title;
    return unmount;
  }, [title, element, envId, darkMode, tenantKey, deployment]);
  return <div ref={container} style={{ height: 600 }} />;
}
