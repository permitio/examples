import { randomBytes } from 'node:crypto';
import { CATEGORIES, SEED_DOCUMENTS } from '#shared/demo';
import type { Category, Document } from '#shared/types';

/**
 * The app's data, in memory like the original demo's: it starts from the seed documents on every
 * start. Permission data does not live here: roles and relationships are in Permit.
 */
export interface Store {
  category(id: string): Category | undefined;
  categories(): readonly Category[];
  document(id: string): Document | undefined;
  documentsIn(categoryId: string): Document[];
  /** A key for a new document: its name as a slug, and a random suffix. */
  newDocumentId(name: string): string;
  add(document: Document): Document;
  update(id: string, changes: { name?: string; content?: string }): Document | undefined;
}

export function createStore(): Store {
  const documents = new Map(SEED_DOCUMENTS.map((doc) => [doc.id, { ...doc }]));
  return {
    category: (id) => CATEGORIES.find((category) => category.id === id),
    categories: () => CATEGORIES,
    document: (id) => documents.get(id),
    documentsIn: (categoryId) => [...documents.values()].filter((d) => d.categoryId === categoryId),
    newDocumentId(name) {
      const slug = name
        .toLowerCase()
        .replaceAll(/[^a-z0-9]+/g, '_')
        .replaceAll(/^_+|_+$/g, '')
        .slice(0, 40);
      return `${slug || 'document'}_${randomBytes(3).toString('hex')}`;
    },
    add(document) {
      documents.set(document.id, document);
      return document;
    },
    update(id, changes) {
      const current = documents.get(id);
      if (current === undefined) return undefined;
      const updated = { ...current, ...changes };
      documents.set(id, updated);
      return updated;
    },
  };
}
