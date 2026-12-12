/**
 * @import {
 *   APIGatewayProxyEvent,
 *   APIGatewayProxyResult
 * } from 'aws-lambda'
 */

/**
 * A Lambda proxy response with a JSON body. `cors: true` in serverless.yml only answers the
 * preflight request; the response itself has to allow the origin too.
 *
 * @param {number} statusCode
 * @param {unknown} body
 * @returns {APIGatewayProxyResult}
 */
export function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(body),
  };
}

/**
 * The request's JSON body as an object, or undefined when it is missing or isn't a JSON object.
 *
 * @param {Pick<APIGatewayProxyEvent, 'body' | 'isBase64Encoded'>} event
 * @returns {Record<string, unknown> | undefined}
 */
export function parseBody(event) {
  if (event.body === null || event.body === '') return undefined;
  const text = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body;
  try {
    /** @type {unknown} */
    const parsed = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
    return /** @type {Record<string, unknown>} */ (parsed);
  } catch {
    return undefined;
  }
}

/**
 * A trimmed, non-empty string of at most `max` characters, or undefined.
 *
 * @param {unknown} value
 * @param {number} max
 * @returns {string | undefined}
 */
export function text(value, max) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed !== '' && trimmed.length <= max ? trimmed : undefined;
}

/**
 * The user the authorizer let through, from the context it returned (src/auth/authorizer.js).
 *
 * @param {Pick<APIGatewayProxyEvent, 'requestContext'>} event
 * @returns {{ email: string; department: string; classification: string }}
 */
export function caller(event) {
  const context = event.requestContext.authorizer ?? {};
  const { email, department, classification } = context;
  if (typeof email !== 'string' || typeof department !== 'string') {
    throw new TypeError('The authorizer context has no email or department');
  }
  return { email, department, classification: String(classification) };
}

/**
 * Wraps a handler so an unexpected error is logged and answered with a 500, not a stack trace.
 *
 * @template {unknown[]} A
 * @param {string} name what the handler does, for the log line
 * @param {(event: APIGatewayProxyEvent, ...rest: A) => Promise<APIGatewayProxyResult>} handler
 * @returns {(event: APIGatewayProxyEvent, ...rest: A) => Promise<APIGatewayProxyResult>}
 */
export function withErrors(name, handler) {
  return async (event, ...rest) => {
    try {
      return await handler(event, ...rest);
    } catch (error) {
      console.error(`${name} failed:`, error);
      return json(500, { message: `Internal error: could not ${name}` });
    }
  };
}
