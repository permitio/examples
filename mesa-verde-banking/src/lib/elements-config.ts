import { cache } from 'react';
import type { ElementsConfig } from '@/lib/api-types';
import { elementsDeployment } from '@/lib/env';
import { describeError } from '@/lib/http';
import { getEnvironmentId } from '@/lib/permit';

/**
 * What the browser needs to show Permit Elements and to end their session, or null when Permit
 * could not be reached. Read once per request.
 */
export const elementsConfig = cache(async (): Promise<ElementsConfig | null> => {
  try {
    return { envId: await getEnvironmentId(), deployment: elementsDeployment() };
  } catch (error) {
    console.error(`[elements] Permit Elements are off: ${describeError(error)}`);
    return null;
  }
});
