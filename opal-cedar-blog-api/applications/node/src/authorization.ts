/** A request to the Cedar agent's `POST /v1/is_authorized`, with entity UIDs in Cedar syntax. */
export interface AuthorizationRequest {
  principal: string;
  action: string;
  resource: string;
  context: Record<string, unknown>;
}

export type Decision = 'Allow' | 'Deny';

/** The Cedar agent could not be reached, or answered with something other than a decision. */
export class AgentError extends Error {
  override name = 'AgentError';
}

/**
 * A Cedar entity UID such as `User::"writer@blog.app"`. The id is written as a JSON string, so a
 * quote or backslash in it stays inside the id instead of ending it.
 */
export function entityUid(type: string, id: string): string {
  return `${type}::${JSON.stringify(id)}`;
}

/**
 * Maps an HTTP request to a Cedar question: the `user` header is the principal, the lowercased
 * method is the action, the first path segment is the resource type, and a JSON object body is the
 * context (so policies can read fields such as `context.published`).
 */
export function buildAuthorizationRequest(
  user: string,
  method: string,
  path: string,
  body: unknown,
): AuthorizationRequest {
  const resourceType = path.split('/')[1] ?? '';
  const context =
    typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  return {
    principal: entityUid('User', user),
    action: entityUid('Action', method.toLowerCase()),
    resource: entityUid('ResourceType', resourceType),
    context,
  };
}

/** Asks the Cedar agent at `agentUrl` for a decision. Throws `AgentError` when it has none. */
export async function isAuthorized(
  agentUrl: string,
  request: AuthorizationRequest,
  fetchFn: typeof fetch = fetch,
): Promise<Decision> {
  let response: Response;
  try {
    response = await fetchFn(new URL('/v1/is_authorized', agentUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    throw new AgentError(`Cedar agent at ${agentUrl} is unreachable: ${String(err)}`, {
      cause: err,
    });
  }
  const text = await response.text();
  if (!response.ok) {
    throw new AgentError(`Cedar agent answered ${response.status}: ${text}`);
  }
  let decision: unknown;
  try {
    decision = (JSON.parse(text) as { decision?: unknown }).decision;
  } catch {
    throw new AgentError(`Cedar agent answered with invalid JSON: ${text}`);
  }
  if (decision !== 'Allow' && decision !== 'Deny') {
    throw new AgentError(`Cedar agent answered without a decision: ${text}`);
  }
  return decision;
}
