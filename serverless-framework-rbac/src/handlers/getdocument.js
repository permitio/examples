import { checkDocumentpermission, getdocument } from '#src/auth/middleware';
import { PermissionType } from '#src/helper_functions/get_resource_permissions';
import { json, withErrors } from '#src/lib/http';

/** @type {import('#src/auth/middleware').DocumentHandler} */
const handler = async (_event, _context, document) =>
  json(200, { message: 'Access Granted!', document });

/** GET /documents/{id}: returns the document if Permit lets the user read it. */
export const getDocument = withErrors(
  'read the document',
  getdocument(checkDocumentpermission(PermissionType.READ)(handler)),
);
