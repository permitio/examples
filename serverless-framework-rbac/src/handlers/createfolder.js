import { randomUUID } from 'node:crypto';
import {
  assignResourceInstanceRoleToUser,
  TENANT,
} from '#src/helper_functions/assign_resource_instance_to_users';
import { permit } from '#src/init_permit';
import { putItem } from '#src/lib/db';
import { caller, json, parseBody, text, withErrors } from '#src/lib/http';

/**
 * POST /folders: any signed-in user may create a folder. Permit gets a Folder instance with the
 * creator as its `admin`, which makes them `owner` of every document put in it.
 */
export const createfolder = withErrors('create the folder', async (event) => {
  const name = text(parseBody(event)?.['name'], 200);
  if (name === undefined) return json(400, { message: 'Send the folder name' });
  const { email } = caller(event);
  const id = randomUUID();

  await permit.api.resourceInstances.create({ key: id, tenant: TENANT, resource: 'Folder' });
  await assignResourceInstanceRoleToUser(email, 'admin', `Folder:${id}`);

  const folder = {
    PK: `FOLDER#${id}`,
    SK: 'FOLDER',
    id,
    name,
    ownerId: email,
    createdAt: new Date().toISOString(),
  };
  await putItem(folder);
  return json(201, folder);
});
