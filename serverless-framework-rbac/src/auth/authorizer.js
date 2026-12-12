/**
 * @import {
 *   APIGatewayAuthorizerResult,
 *   APIGatewayTokenAuthorizerEvent
 * } from 'aws-lambda'
 */
import jwt from 'jsonwebtoken';
import { jwtSecret } from '#src/lib/config';

/**
 * The API Gateway TOKEN authorizer in front of the folder and document functions. It verifies the
 * login token (src/auth/login.js) and passes the user's email, department and classification to the
 * function as `event.requestContext.authorizer`. A missing or invalid token gets a 401.
 *
 * @param {APIGatewayTokenAuthorizerEvent} event
 * @returns {Promise<APIGatewayAuthorizerResult>}
 */
export async function handler(event) {
  const token = /^Bearer (\S+)$/.exec(event.authorizationToken ?? '')?.[1];
  if (token === undefined) throw new Error('Unauthorized');

  /** @type {string | jwt.JwtPayload} */
  let claims;
  try {
    claims = jwt.verify(token, jwtSecret(), { algorithms: ['HS256'] });
  } catch {
    throw new Error('Unauthorized');
  }
  if (typeof claims === 'string') throw new Error('Unauthorized');
  const { sub, department, classification } = claims;
  if (typeof sub !== 'string' || typeof department !== 'string') throw new Error('Unauthorized');

  return {
    principalId: sub,
    policyDocument: {
      Version: '2012-10-17',
      Statement: [
        { Action: 'execute-api:Invoke', Effect: 'Allow', Resource: wholeStage(event.methodArn) },
      ],
    },
    context: { userId: sub, email: sub, department, classification: String(classification) },
  };
}

/**
 * Every method of the stage the request is for. API Gateway caches the policy for the token (five
 * minutes by default), so a policy for this one method would deny the token's other requests.
 *
 * @param {string} methodArn `arn:aws:execute-api:<region>:<account>:<api>/<stage>/<method>/<path>`
 * @returns {string}
 */
export function wholeStage(methodArn) {
  const [api, stage] = methodArn.split('/');
  return `${api}/${stage}/*`;
}
