import type { MongoAbility } from '@casl/ability';
import { type ActionResourceSchema, Permit } from 'permit-fe-sdk';
import { CATEGORIES } from '#shared/demo';

/** CASL abilities whose subjects are Permit resource instances, such as `Category:finance`. */
export type AppAbility = MongoAbility<[string, string]>;

/** The feature flags the UI shows or hides something for, per category and per document. */
export const CATEGORY_FLAGS = ['list-documents', 'create-document', 'manage-members'] as const;
export const DOCUMENT_FLAGS = ['read', 'edit'] as const;

/**
 * Every check the UI needs, on exact resource instances (`Category:finance`, not `Category`): in
 * ReBAC, permissions come from relationships to specific instances.
 */
export function uiChecks(documentIds: readonly string[]): ActionResourceSchema[] {
  return [
    ...CATEGORIES.flatMap(({ id }) =>
      CATEGORY_FLAGS.map((action) => ({ action, resource: `Category:${id}` })),
    ),
    ...documentIds.flatMap((id) =>
      DOCUMENT_FLAGS.map((action) => ({ action, resource: `Document:${id}` })),
    ),
  ];
}

/**
 * Loads what `userId` may do, in one request to the server's `/api/permissions`, which asks the
 * PDP. Pass the ids of the documents on screen to load their flags too.
 */
export async function getAbility(userId: string, documentIds: readonly string[] = []) {
  const permit = Permit({ loggedInUser: userId, backendUrl: '/api/permissions' });
  await permit.loadLocalStateBulk(uiChecks(documentIds));
  return permit;
}
