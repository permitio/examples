import { randomUUID } from 'node:crypto';
import {
  assignResourceInstanceRoleToUser,
  TENANT,
} from '#src/helper_functions/assign_resource_instance_to_users';
import { permit } from '#src/init_permit';
import { getFolder, putItem } from '#src/lib/db';
import { caller, json, parseBody, text, withErrors } from '#src/lib/http';

/**
 * POST /document: creates a document in the user's department.
 *
 * - ABAC: Permit must allow `create` on a Document with that `department`, which the rules only do
 *   for Engineering and QA users with the Admin classification, in their own department.
 * - With a `folderId`, the user also needs `create` on that folder (its `admin` has it). The document
 *   is linked to the folder (`parent`), so the folder's roles derive roles on it.
 * - Without one, the creator becomes the document's `owner`.
 */
export const createDocument = withErrors('create the document', async (event) => {
  const body = parseBody(event);
  const name = text(body?.['name'], 200);
  const folderId = body?.['folderId'] === undefined ? undefined : text(body['folderId'], 64);
  if (name === undefined) return json(400, { message: 'Send the document name' });
  if (body?.['folderId'] !== undefined && folderId === undefined) {
    return json(400, { message: 'folderId must be a folder ID' });
  }
  const { email, department } = caller(event);
  const attributes = { department };

  const mayCreate = await permit.check(email, 'create', {
    type: 'Document',
    tenant: TENANT,
    attributes,
  });
  if (!mayCreate) {
    return json(403, { message: `Permission denied: you may not create ${department} documents` });
  }
  if (folderId !== undefined) {
    if ((await getFolder(folderId)) === undefined) {
      return json(404, { message: 'Folder not found' });
    }
    if (!(await permit.check(email, 'create', `Folder:${folderId}`))) {
      return json(403, { message: 'Permission denied: you may not add documents to that folder' });
    }
  }

  const id = randomUUID();
  await permit.api.resourceInstances.create({
    key: id,
    tenant: TENANT,
    resource: 'Document',
    attributes,
  });
  if (folderId === undefined) {
    await assignResourceInstanceRoleToUser(email, 'owner', `Document:${id}`);
  } else {
    await permit.api.relationshipTuples.create({
      subject: `Folder:${folderId}`,
      relation: 'parent',
      object: `Document:${id}`,
      tenant: TENANT,
    });
  }

  const document = {
    PK: folderId === undefined ? `DOCUMENT#${id}` : `FOLDER#${folderId}`,
    SK: folderId === undefined ? 'METADATA' : `DOCUMENT#${id}`,
    id,
    name,
    department,
    folderId: folderId ?? null,
    ownerId: email,
    createdAt: new Date().toISOString(),
  };
  await putItem(document);
  return json(201, document);
});
