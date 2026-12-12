import { Lock } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { DocumentTable } from '@/components/document-table';
import { FeatureFlags } from '@/components/feature-flags';
import Header from '@/components/header';
import {
  assignCategoryMember,
  createDocument,
  fetchCategoryDocuments,
  fetchDocument,
  updateDocument,
} from '@/lib/api';
import { usePermissions } from '@/lib/permissions';
import { permitState } from '@/lib/permit';
import { useUser } from '@/lib/user';
import { CATEGORIES } from '#shared/demo';
import type { CategoryRole, Document } from '#shared/types';

/** One category's documents (the original's pages/categories/[categoryId].tsx). */
export default function CategoryPage() {
  const { categoryId = '' } = useParams();
  const { user } = useUser();
  const { permissionsLoaded, error: permissionsError, reload } = usePermissions();
  const [isLoading, setIsLoading] = useState(true);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [accessError, setAccessError] = useState<string>();
  const categoryName = CATEGORIES.find(({ id }) => id === categoryId)?.name ?? categoryId;

  const loadDocuments = useCallback(
    async (isCurrent: () => boolean = () => true) => {
      const docs = await fetchCategoryDocuments(categoryId, user.key);
      if (!isCurrent()) return;
      setDocuments(docs);
      // The documents' own flags (read, edit) need their ids, so they load once the list is in.
      await reload(docs.map(({ id }) => id));
    },
    [categoryId, user.key, reload],
  );

  useEffect(() => {
    // Set to false when the user or category changes, so a late answer is dropped.
    let current = true;
    const loadData = async () => {
      if (!permissionsLoaded) return;

      // Check if user can access this category
      const canAccess = permitState?.check('list-documents', `Category:${categoryId}`, {}, {});

      if (!canAccess) {
        setAccessError(`You don't have access to view documents in this category`);
        return;
      }
      setAccessError(undefined);

      // Load documents if user has access
      setIsLoading(true);
      try {
        await loadDocuments(() => current);
      } catch (error) {
        if (current) setAccessError(error instanceof Error ? error.message : String(error));
      } finally {
        if (current) setIsLoading(false);
      }
    };

    void loadData();
    return () => {
      current = false;
    };
  }, [categoryId, permissionsLoaded, loadDocuments]);

  const onCreate = async (fields: { name: string; content: string }) => {
    await createDocument(categoryId, fields, user.key);
    await loadDocuments();
  };
  const onUpdate = async (documentId: string, fields: { name: string; content: string }) => {
    await updateDocument(documentId, fields, user.key);
    await loadDocuments();
  };
  const onAssign = async (member: { userId: string; role: CategoryRole }) =>
    (await assignCategoryMember(categoryId, member, user.key)).message;
  const onRead = useCallback((id: string) => fetchDocument(id, user.key), [user.key]);

  const error = permissionsError ?? accessError;
  return (
    <>
      <Header currentPage={categoryName} />
      <main className="mx-auto max-w-7xl px-4 py-8">
        {!permissionsLoaded ? (
          <p className="text-muted-foreground">Loading permissions...</p>
        ) : error ? (
          <div
            role="alert"
            className="mx-auto mt-12 flex max-w-lg flex-col items-center rounded-lg border bg-white p-10 text-center shadow-sm"
          >
            <Lock className="mb-4 h-12 w-12 text-destructive" />
            <h1 className="mb-2 text-2xl font-bold">{categoryName}</h1>
            <p className="mb-6 text-muted-foreground">{error}</p>
            <Link to="/" className="text-sm font-medium text-primary hover:underline">
              Back to categories
            </Link>
          </div>
        ) : (
          <>
            <FeatureFlags categoryId={categoryId} documents={documents} />
            <DocumentTable
              categoryId={categoryId}
              categoryName={categoryName}
              documents={documents}
              isLoading={isLoading}
              onCreate={onCreate}
              onUpdate={onUpdate}
              onAssign={onAssign}
              onRead={onRead}
            />
          </>
        )}
      </main>
    </>
  );
}
