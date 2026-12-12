import { Router } from 'express';
import { TENANT } from '#shared/demo';
import type { CategorySummary, Document } from '#shared/types';
import { documentTuple } from '#setup/policy';
import { forbidden, notFound } from '#server/errors';
import { callerOf } from '#server/permissions';
import {
  isAllowed,
  type PermitClient,
  type WaitOptions,
  waitUntilAllowed,
  writeToPermit,
} from '#server/permit';
import type { Store } from '#server/store';
import { parseMember, parseNewDocument } from '#server/validate';

export function categoryRoutes(permit: PermitClient, store: Store, wait: WaitOptions = {}): Router {
  const router = Router();

  const categoryOf = (id: string) => {
    const category = store.category(id);
    if (category === undefined) throw notFound(`No category ${id}.`);
    return category;
  };

  // The categories the caller may list documents in, with their document counts.
  router.get('/', async (req, res) => {
    const userId = callerOf(req);
    const accessible = await Promise.all(
      store.categories().map(async (category): Promise<CategorySummary | null> => {
        // Permit check: does the caller have a role on this category that grants list-documents?
        const canAccess = await isAllowed(
          permit,
          userId,
          'list-documents',
          `Category:${category.id}`,
        );
        if (!canAccess) return null;
        return { ...category, documentCount: store.documentsIn(category.id).length };
      }),
    );
    res.json(accessible.filter((category) => category !== null));
  });

  router.get('/:categoryId/documents', async (req, res) => {
    const userId = callerOf(req);
    const { id } = categoryOf(req.params.categoryId);
    if (!(await isAllowed(permit, userId, 'list-documents', `Category:${id}`))) {
      throw forbidden('Not authorized to view documents in this category');
    }
    res.json(store.documentsIn(id));
  });

  // Creates a document: a new Document instance in Permit whose parent is the category, so the
  // category's roles reach it through the role derivations.
  router.post('/:categoryId/documents', async (req, res) => {
    const userId = callerOf(req);
    const { id: categoryId } = categoryOf(req.params.categoryId);
    if (!(await isAllowed(permit, userId, 'create-document', `Category:${categoryId}`))) {
      throw forbidden('Not authorized to create documents in this category');
    }
    const fields = parseNewDocument(req.body);
    const document: Document = { id: store.newDocumentId(fields.name), categoryId, ...fields };

    // Permit write: the Document instance.
    await writeToPermit(`create Document:${document.id}`, () =>
      permit.api.resourceInstances.create({
        resource: 'Document',
        key: document.id,
        tenant: TENANT,
      }),
    );
    // Permit write: Category:<categoryId> is the parent of the new document.
    await writeToPermit(`make Category:${categoryId} the parent of Document:${document.id}`, () =>
      permit.api.relationshipTuples.create(documentTuple(document.id, categoryId)),
    );
    // The creator may read the document once the PDP has the new relationship.
    await waitUntilAllowed(permit, userId, 'read', `Document:${document.id}`, wait);

    res.status(201).json(store.add(document));
  });

  // Gives one of the demo users a role on the category (Category#Admin, #Editor or #Viewer).
  router.post('/:categoryId/members', async (req, res) => {
    const adminId = callerOf(req);
    const { id: categoryId } = categoryOf(req.params.categoryId);
    const resource = `Category:${categoryId}`;
    if (!(await isAllowed(permit, adminId, 'manage-members', resource))) {
      throw forbidden('Not authorized to manage category members');
    }
    const { userId, role } = parseMember(req.body);

    // Permit write: a role on this one category instance (a resource role assignment). A 409
    // means the user has this role already, which is the outcome asked for.
    await writeToPermit(
      `assign ${role} on ${resource} to ${userId}`,
      () =>
        permit.api.roleAssignments.assign({
          user: userId,
          role,
          tenant: TENANT,
          resource_instance: resource,
        }),
      { conflictIsDone: true },
    );
    // Every category role grants list-documents: wait until the PDP has the new role.
    await waitUntilAllowed(permit, userId, 'list-documents', resource, wait);

    res.json({ message: `${userId} is now ${role} of ${categoryId}.` });
  });

  return router;
}
