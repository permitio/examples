// Gives a user a role on a folder, as an admin would in the Permit console: the API has no
// endpoint for sharing folders. With `editor`, the user may read and delete the folder's documents
// through the Folder:editor → Document:editor derivation.
//
//   node scripts/assign-folder-role.js <email> <folder id> [editor|admin]
import { existsSync } from 'node:fs';
import { Permit } from 'permitio';
import { requireEnv } from '#src/lib/config';
import { resourceConfig } from '#scripts/policy';

if (existsSync('.env')) process.loadEnvFile('.env');
const [email, folderId, role = 'editor'] = process.argv.slice(2);
if (email === undefined || folderId === undefined || !(role in resourceConfig.Folder.roles)) {
  console.error('usage: node scripts/assign-folder-role.js <email> <folder id> [editor|admin]');
  process.exit(2);
}

const permit = new Permit({
  token: requireEnv('PERMIT_SDK_TOKEN'),
  apiUrl: process.env['PERMIT_API_URL'] || 'https://api.permit.io',
});
await permit.api.roleAssignments.assign({
  user: email.toLowerCase(),
  role,
  resource_instance: `Folder:${folderId}`,
  tenant: 'default',
});
console.log(`${email} is now ${role} of Folder:${folderId}`);
