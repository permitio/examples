import { FileText } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Label, Textarea } from '@/components/ui/fields';
import type { Document } from '#shared/types';

interface DocumentModalProps {
  onClose: () => void;
  /** The document to edit; none to create one. */
  document?: Document | undefined;
  onSave: (fields: { name: string; content: string }) => Promise<void>;
}

/** Creates or edits a document. The page opens it only when the matching flag is on. */
export function DocumentModal({ onClose, document, onSave }: DocumentModalProps) {
  const [name, setName] = useState(document?.name ?? '');
  const [content, setContent] = useState(document?.content ?? '');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string>();
  const mode = document ? 'edit' : 'create';

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsSaving(true);
    setError(undefined);
    try {
      await onSave({ name, content });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={
        <>
          <FileText className="h-5 w-5" />
          {mode === 'create' ? 'Create New Document' : 'Edit Document'}
        </>
      }
      description={
        mode === 'create'
          ? 'Create a new document in this category'
          : 'Make changes to your document here'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="name">Name</Label>
          <Input
            id="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Document name"
            maxLength={80}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="content">Content</Label>
          <Textarea
            id="content"
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Document content"
            maxLength={5000}
            required
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSaving}>
            {isSaving ? 'Saving...' : mode === 'create' ? 'Create' : 'Save Changes'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
