/** Helpers to call Pages Router handlers the way Next.js does, with a real Auth0 session cookie. */
import type { User } from '@auth0/nextjs-auth0/types';
import { generateSessionCookie } from '@auth0/nextjs-auth0/testing';
import type { NextApiRequest, NextApiResponse } from 'next';

/** The session cookie Auth0's SDK sets after login, made with the SDK's own testing helper. */
export async function sessionCookie(user: User): Promise<string> {
  const secret = process.env['AUTH0_SECRET'];
  if (secret === undefined) throw new Error('vitest.config.ts must set AUTH0_SECRET');
  const value = await generateSessionCookie(
    {
      user,
      tokenSet: {
        accessToken: 'at',
        idToken: 'it',
        expiresAt: Math.floor(Date.now() / 1000) + 600,
      },
    },
    { secret },
  );
  return `__session=${value}`;
}

/** An incoming request as a Pages Router API route receives it. */
export function apiRequest(init: {
  method: string;
  cookie?: string;
  query?: Record<string, string>;
  body?: unknown;
}): NextApiRequest {
  return {
    method: init.method,
    url: '/api/tasks',
    headers: {
      host: 'localhost:3000',
      ...(init.cookie === undefined ? {} : { cookie: init.cookie }),
    },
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
    getHeader(name: string) {
      return sent.headers[name.toLowerCase()];
    },
  };
  return { res: res as unknown as NextApiResponse, sent };
}
