import { expect } from '@playwright/test';
import { type PdpMode, PDP_URL } from '#e2e/env';

/** Gives the user a role in the mock PDP (or none), or makes its checks fail. */
export async function setPdpMode(mode: PdpMode): Promise<void> {
  const response = await fetch(`${PDP_URL}/e2e/mode`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  expect(response.status).toBe(200);
}
