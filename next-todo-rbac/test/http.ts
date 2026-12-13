/** Helpers to call Pages Router handlers the way Next.js does. */
import type { NextApiRequest, NextApiResponse } from 'next';

/** An incoming request as a Pages Router API route receives it. */
export function apiRequest(init: {
  method: string;
  url?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
}): NextApiRequest {
  return {
    method: init.method,
    url: init.url ?? '/api/tasks',
    headers: { host: 'localhost:3000', ...init.headers },
    cookies: {},
    query: init.query ?? {},
    body: init.body,
  } as unknown as NextApiRequest;
}

export interface Captured {
  status: number;
  body: unknown;
  headers: Record<string, string>;
}

/** A response that records what the handler sent. */
export function apiResponse(): { res: NextApiResponse; sent: Captured } {
  const sent: Captured = { status: 200, body: undefined, headers: {} };
  const res = {
    status(code: number) {
      sent.status = code;
      return res;
    },
    json(body: unknown) {
      sent.body = body;
      return res;
    },
    setHeader(name: string, value: string) {
      sent.headers[name.toLowerCase()] = value;
      return res;
    },
  };
  return { res: res as unknown as NextApiResponse, sent };
}
