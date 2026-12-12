import { Router } from 'express';
import { forbidden, notFound } from '#server/errors';
import { callerOf } from '#server/permissions';
import { isAllowed, type PermitClient } from '#server/permit';
import type { Store } from '#server/store';
import { parseDocumentUpdate } from '#server/validate';

/**
 * The document routes ask about the Document instance itself. Nobody has a role on a document
 * directly: the PDP derives Document#Editor or Document#Viewer from the user's role on the
 * document's parent category.
 */
export function documentRoutes(permit: PermitClient, store: Store): Router {
  const router = Router();

  const documentOf = (id: string) => {
    const document = store.document(id);
    if (document === undefined) throw notFound('Document not found');
    return document;
  };

  router.get('/:documentId', async (req, res) => {
    const userId = callerOf(req);
    const document = documentOf(req.params.documentId);
    // Permit check: read on Document:<id>, granted by a role on its parent category.
    if (!(await isAllowed(permit, userId, 'read', `Document:${document.id}`))) {
      throw forbidden('Not authorized to access this document');
    }
    res.json(document);
  });

  router.put('/:documentId', async (req, res) => {
    const userId = callerOf(req);
    const document = documentOf(req.params.documentId);
    // Permit check: edit on Document:<id>; Category#Admin and #Editor derive Document#Editor.
    if (!(await isAllowed(permit, userId, 'edit', `Document:${document.id}`))) {
      throw forbidden('Not authorized to edit this document');
    }
    res.json(store.update(document.id, parseDocumentUpdate(req.body)));
  });

  return router;
}
