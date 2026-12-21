/**
 * @import {
 *   APIGatewayProxyEvent,
 *   APIGatewayProxyResult,
 *   Context
 * } from 'aws-lambda'
 */

/**
 * @typedef {object} EventOptions
 * @property {unknown} [body] sent as JSON; a string is sent as is
 * @property {Record<string, string>} [pathParameters]
 * @property {Record<string, string>} [authorizer] the authorizer's context
 */

/**
 * An API Gateway proxy event with the fields the functions read.
 *
 * @param {EventOptions} [options]
 * @returns {APIGatewayProxyEvent}
 */
export function apiEvent({ body, pathParameters, authorizer } = {}) {
  return /** @type {APIGatewayProxyEvent} */ (
    /** @type {unknown} */ ({
      body: body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body),
      isBase64Encoded: false,
      pathParameters: pathParameters ?? null,
      requestContext: { authorizer: authorizer ?? null },
    })
  );
}

/** The authorizer's context for a user. */
export const ALICE = {
  email: 'alice@example.com',
  department: 'Engineering',
  classification: 'Admin',
};

/** An empty Lambda context: the functions don't read it. */
export const context = /** @type {Context} */ ({});

/**
 * The parsed body of a response.
 *
 * @param {APIGatewayProxyResult} result
 * @returns {Record<string, unknown>}
 */
export function bodyOf(result) {
  return JSON.parse(result.body);
}
