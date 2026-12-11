import { vi } from 'vitest';
import type { ApiRequest, ApiResponse, PermitRestClient } from '@/setup/permit-rest';

/**
 * A PermitRestClient that records each request and answers it with `answer`. It stands in at the
 * HTTP boundary, so the setup steps run as they do against Permit.
 */
export function fakeRestClient(answer: (request: ApiRequest) => ApiResponse) {
  const sent: ApiRequest[] = [];
  const send = vi.fn(async (request: ApiRequest) => {
    sent.push(request);
    return answer(request);
  });
  const client = {
    send,
    sendAll: async (requests: readonly ApiRequest[]) => {
      for (const request of requests) await send(request);
    },
  } as unknown as PermitRestClient;
  return { client, sent };
}
