import { createMongoAbility, type MongoAbility } from '@casl/ability';
import { type ActionResourceSchema, Permit, type PermitCheckSchema } from 'permit-fe-sdk';
import { CATEGORIES } from '#shared/demo';

/** CASL abilities whose subjects are Permit resource instances, such as `Category:finance`. */
export type AppAbility = MongoAbility<[string, string]>;

/**
 * The ability every `<Can>` reads. getAbility() replaces its rules, and the components that use it
 * re-render.
 */
export const ability: AppAbility = createMongoAbility<AppAbility>();

/** The permit-fe-sdk client of the last load; `permitState.check()` reads its stored answers. */
export let permitState: PermitCheckSchema | undefined;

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
  // permit-fe-sdk loads once per page; reset() lets it load again for another user or new
  // documents.
  permit.reset();
  await permit.loadLocalStateBulk(uiChecks(documentIds));
  permitState = permit;
  // The same answers as CASL rules: { action, subject: 'Document:budget_report', inverted }.
  ability.update(permit.getCaslJson().map((rule) => ({ ...rule })));
}
