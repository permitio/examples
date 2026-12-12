import { Permit } from 'permitio';

import type { AppConfig } from '#src/config';

/** Seconds the PDP may take to apply a write the app sends through it before the write fails. */
export const FACTS_SYNC_TIMEOUT_S = 10;

/**
 * The Permit client. Its writes of instances, relationships and role assignments go through the PDP
 * (`proxyFactsViaPdp`), which forwards each one to Permit and answers once it holds the change, so
 * a check made right after a sync sees the synced data.
 */
export function createPermit(config: AppConfig): Permit {
  return new Permit({
    token: config.apiKey,
    pdp: config.pdpUrl,
    apiUrl: config.apiUrl,
    proxyFactsViaPdp: true,
    factsSyncTimeout: FACTS_SYNC_TIMEOUT_S,
    factsSyncTimeoutPolicy: 'fail',
  });
}
