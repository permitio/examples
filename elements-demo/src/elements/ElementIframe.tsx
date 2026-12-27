'use client';

import permit from '@permitio/permit-js';
import type { ElementProps } from '@/elements/MountedElement';

/** Shows an element in an iframe of your own. Not after a private browser login. */
export function ElementIframe({ title, deployment, ...options }: ElementProps) {
  const src = permit.elements.elementUrl({ ...options, ...deployment });
  return <iframe src={src} title={title} style={{ width: '100%', height: 600, border: 'none' }} />;
}
