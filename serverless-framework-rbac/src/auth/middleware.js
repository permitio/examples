/**
 * @import {
 *   APIGatewayProxyEvent,
 *   APIGatewayProxyResult,
 *   Context
 * } from 'aws-lambda'
 */
/** @import {Document} from '#src/lib/db' */
import { getResourcePermissions } from '#src/helper_functions/get_resource_permissions';
import { getDocument } from '#src/lib/db';
import { caller, json } from '#src/lib/http';

/**
 * @typedef {(
 *   event: APIGatewayProxyEvent,
 *   context: Context,
 *   document: Document,
 * ) => Promise<APIGatewayProxyResult>} DocumentHandler
 */

/**
 * Loads the document named by the `{id}` path parameter and hands it to the handler, or answers 404.
 *
 * @param {DocumentHandler} handler
 * @returns {(event: APIGatewayProxyEvent, context: Context) => Promise<APIGatewayProxyResult>}
 */
export function getdocument(handler) {
  return async (event, context) => {
    const id = event.pathParameters?.['id'];
    const document = id === undefined ? undefined : await getDocument(id);
    if (document === undefined) return json(404, { message: 'Document not found' });
    return handler(event, context, document);
  };
}

/**
 * Lets the request through only if Permit allows the user the action on this document instance:
 * through a role on it (`owner`, `editor`), a role derived from its parent folder, or the ABAC
 * rules on its `department`.
 *
 * @param {string} action
 * @returns {(handler: DocumentHandler) => DocumentHandler}
 */
export function checkDocumentpermission(action) {
  return (handler) => async (event, context, document) => {
    const permitted = await getResourcePermissions({
      user: caller(event).email,
      resource_instance: `Document:${document.id}`,
      permission: action,
    });
    if (!permitted) return json(403, { message: 'Access denied' });
    return handler(event, context, document);
  };
}
