import { NextResponse } from 'next/server';
import { TrinoQueryError } from '@/lib/trino';
import {
  PROJECT_STATUSES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type ErrorBody,
  type ProjectInput,
  type TaskInput,
  type TaskUpdate,
} from '@/lib/types';

/** A request the route rejects before it reaches Trino. */
export class RequestError extends Error {
  readonly status: 400 | 401;

  constructor(status: 400 | 401, message: string) {
    super(message);
    this.name = 'RequestError';
    this.status = status;
  }
}

const USER_KEY = /^[A-Za-z0-9_.@-]{1,64}$/;

/**
 * The demo user the request acts as, from the `x-user` header the user switcher sets. The app has
 * no sign-in: it passes this name to Trino as the query user, which the PDP checks in Permit.
 */
export function demoUser(request: Request): string {
  const user = request.headers.get('x-user');
  if (user === null || user === '') throw new RequestError(401, 'Pick a user first (x-user)');
  if (!USER_KEY.test(user)) throw new RequestError(400, `Not a valid user key: ${user}`);
  return user;
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new RequestError(400, 'The body is not JSON');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new RequestError(400, 'The body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

function requiredText(body: Record<string, unknown>, field: string, max: number): string {
  const value = body[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new RequestError(400, `${field} is required`);
  }
  if (value.length > max) throw new RequestError(400, `${field} is longer than ${max} characters`);
  return value.trim();
}

function optionalText(body: Record<string, unknown>, field: string, max: number): string {
  const value = body[field] ?? '';
  if (typeof value !== 'string') throw new RequestError(400, `${field} must be text`);
  if (value.length > max) throw new RequestError(400, `${field} is longer than ${max} characters`);
  return value.trim();
}

function oneOf<T extends string>(
  body: Record<string, unknown>,
  field: string,
  allowed: readonly T[],
): T {
  const value = body[field];
  const match = allowed.find((option) => option === value);
  if (match === undefined) {
    throw new RequestError(400, `${field} must be one of: ${allowed.join(', ')}`);
  }
  return match;
}

/** A positive integer id from a JSON body or a query string. */
export function parseId(value: unknown, field = 'id'): number {
  const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
    throw new RequestError(400, `${field} must be a positive integer`);
  }
  return id;
}

export function parseProjectInput(body: Record<string, unknown>): ProjectInput {
  return {
    name: requiredText(body, 'name', 200),
    description: optionalText(body, 'description', 2000),
    status: oneOf(body, 'status', PROJECT_STATUSES),
  };
}

export function parseTaskUpdate(body: Record<string, unknown>): TaskUpdate {
  return {
    title: requiredText(body, 'title', 300),
    description: optionalText(body, 'description', 2000),
    status: oneOf(body, 'status', TASK_STATUSES),
    priority: oneOf(body, 'priority', TASK_PRIORITIES),
    assignedTo: optionalText(body, 'assignedTo', 100),
  };
}

export function parseTaskInput(body: Record<string, unknown>): TaskInput {
  return { projectId: parseId(body['projectId'], 'projectId'), ...parseTaskUpdate(body) };
}

export function notFound(what: string): NextResponse<ErrorBody> {
  return NextResponse.json({ error: `${what} not found` }, { status: 404 });
}

/**
 * The answer for a failed request: 400/401 for a bad request, 403 with Trino's reason when the PDP
 * denied a check, 500 otherwise.
 */
export function errorResponse(error: unknown, action: string): NextResponse<ErrorBody> {
  if (error instanceof RequestError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof TrinoQueryError && error.maskedWrite) {
    return NextResponse.json(
      {
        error: `Permission denied: you may not ${action}`,
        details: `Trino masks columns of this table for you, so it refuses the write (${error.message})`,
      },
      { status: 403 },
    );
  }
  if (error instanceof TrinoQueryError && error.accessDenied) {
    return NextResponse.json(
      { error: `Permission denied: you may not ${action}`, details: error.message },
      { status: 403 },
    );
  }
  console.error(`Could not ${action}:`, error);
  const details = error instanceof Error ? error.message : String(error);
  return NextResponse.json({ error: `Could not ${action}`, details }, { status: 500 });
}
