import type { NextApiHandler, NextApiRequest, NextApiResponse } from 'next';

export interface Answer {
  status: number;
  body: unknown;
  headers: Record<string, string>;
}

interface Call {
  method?: string;
  body?: unknown;
}

/**
 * Calls a Pages Router API handler with a request and a response that record only what the handlers
 * in pages/api use: the method, the body, `status`, `json` and `setHeader`. The session lookup is
 * mocked, so the request needs no cookies.
 */
export async function call(handler: NextApiHandler, request: Call = {}): Promise<Answer> {
  const answer: Answer = { status: 0, body: undefined, headers: {} };
  const req = {
    method: request.method ?? 'GET',
    url: '/api/test',
    query: {},
    headers: {},
    body: request.body,
  };
  const res = {
    status(code: number) {
      answer.status = code;
      return res;
    },
    json(body: unknown) {
      answer.body = body;
      return res;
    },
    setHeader(name: string, value: string) {
      answer.headers[name] = value;
      return res;
    },
  };
  await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
  return answer;
}
