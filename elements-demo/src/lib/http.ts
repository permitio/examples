export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

export function badRequest(error: string): Response {
  return json({ error }, 400);
}

/** An error's message, without the request or response objects some errors carry. */
export function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** The request's JSON body, or undefined when it is not JSON. */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return (await request.json()) as unknown;
  } catch {
    return undefined;
  }
}
