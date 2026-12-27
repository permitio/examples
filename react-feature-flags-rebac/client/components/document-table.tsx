import { Can } from '@casl/react';
import { Edit, Eye, FileText, Plus, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DocumentModal } from '@/components/document-modal';
import { MembersDialog } from '@/components/members-dialog';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import type { CategoryRole, Document } from '#shared/types';

interface DocumentTableProps {
  categoryId: string;
  categoryName: string;
  documents: Document[];
  isLoading: boolean;
  onCreate: (fields: { name: string; content: string }) => Promise<void>;
  onUpdate: (documentId: string, fields: { name: string; content: string }) => Promise<void>;
  onAssign: (member: { userId: string; role: CategoryRole }) => Promise<string>;
  onRead: (documentId: string) => Promise<Document>;
}

/** Reads the document from the API, which checks `read` on it, and shows it. */
function DocumentViewer({
  document,
  onClose,
  onRead,
}: {
  document: Document;
  onClose: () => void;
  onRead: (documentId: string) => Promise<Document>;
}) {
  const [result, setResult] = useState<{ content: string } | { error: string }>();
  useEffect(() => {
    let current = true;
    onRead(document.id).then(
      ({ content }) => current && setResult({ content }),
      (reason: unknown) =>
        current && setResult({ error: reason instanceof Error ? reason.message : String(reason) }),
    );
    return () => {
      current = false;
    };
  }, [document.id, onRead]);

  return (
    <Dialog
      open
      onClose={onClose}
      title={
        <>
          <FileText className="h-5 w-5" />
          {document.name}
        </>
      }
      description={`Document:${document.id}`}
    >
      {result === undefined ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : 'error' in result ? (
        <p role="alert" className="text-sm text-destructive">
          {result.error}
        </p>
      ) : (
        <p className="text-sm whitespace-pre-wrap">{result.content}</p>
      )}
    </Dialog>
  );
}

type Modal =
  | { kind: 'create' }
  | { kind: 'edit'; document: Document }
  | { kind: 'view'; document: Document }
  | { kind: 'members' };

/**
 * The documents of one category. Every control is behind a feature flag: `<Can>` renders it only
 * when the PDP allowed that action on that exact category or document.
 */
export function DocumentTable(props: DocumentTableProps) {
  const { categoryId, categoryName, documents, isLoading } = props;
  const [modal, setModal] = useState<Modal>();
  const close = () => setModal(undefined);
  const category = `Category:${categoryId}`;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-y-3">
        <h1 className="text-3xl font-bold">{categoryName}</h1>
        <div className="flex gap-2">
          <Can I="manage-members" a={category}>
            <Button variant="outline" onClick={() => setModal({ kind: 'members' })}>
              <UserPlus className="h-4 w-4" /> Add Member
            </Button>
          </Can>
          <Can I="create-document" a={category}>
            <Button onClick={() => setModal({ kind: 'create' })}>
              <Plus className="h-4 w-4" /> Create Document
            </Button>
          </Can>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-white">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/60 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Content</th>
              <th className="w-32 px-4 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={3} className="h-24 text-center text-muted-foreground">
                  Loading documents...
                </td>
              </tr>
            ) : documents.length === 0 ? (
              <tr>
                <td colSpan={3} className="h-24 text-center text-muted-foreground">
                  No documents found
                </td>
              </tr>
            ) : (
              documents.map((document) => {
                const resource = `Document:${document.id}`;
                return (
                  <tr key={document.id} className="border-b last:border-0 hover:bg-muted/40">
                    <td className="px-4 py-3 font-medium">
                      <span className="flex items-center gap-2">
                        <FileText className="h-4 w-4" />
                        {document.name}
                      </span>
                    </td>
                    <td className="w-full max-w-0 truncate px-4 py-3 text-muted-foreground md:w-auto md:max-w-md">
                      {document.content}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-1">
                        <Can I="read" a={resource}>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Read ${document.name}`}
                            onClick={() => setModal({ kind: 'view', document })}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                        </Can>
                        <Can I="edit" a={resource}>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Edit ${document.name}`}
                            onClick={() => setModal({ kind: 'edit', document })}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                        </Can>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {modal?.kind === 'create' && <DocumentModal onClose={close} onSave={props.onCreate} />}
      {modal?.kind === 'edit' && (
        <DocumentModal
          onClose={close}
          document={modal.document}
          onSave={(fields) => props.onUpdate(modal.document.id, fields)}
        />
      )}
      {modal?.kind === 'view' && (
        <DocumentViewer document={modal.document} onClose={close} onRead={props.onRead} />
      )}
      {modal?.kind === 'members' && (
        <MembersDialog categoryName={categoryName} onClose={close} onAssign={props.onAssign} />
      )}
    </>
  );
}
