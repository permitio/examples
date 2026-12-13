import { UserPlus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Label, Select } from '@/components/ui/fields';
import { DEMO_USERS } from '#shared/demo';
import { CATEGORY_ROLES, type CategoryRole } from '#shared/types';

interface MembersDialogProps {
  categoryName: string;
  onClose: () => void;
  onAssign: (member: { userId: string; role: CategoryRole }) => Promise<string>;
}

/**
 * Gives a demo user a role on the category. The server assigns it in Permit
 * (`permit.api.roleAssignments.assign`), and the documents in the category follow through the role
 * derivations.
 */
export function MembersDialog({ categoryName, onClose, onAssign }: MembersDialogProps) {
  const [userId, setUserId] = useState(DEMO_USERS.at(-1)?.key ?? '');
  const [role, setRole] = useState<CategoryRole>('Editor');
  const [isSaving, setIsSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string }>();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsSaving(true);
    try {
      setResult({ ok: true, message: await onAssign({ userId, role }) });
    } catch (reason) {
      setResult({ ok: false, message: reason instanceof Error ? reason.message : String(reason) });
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
          <UserPlus className="h-5 w-5" />
          Add a member to {categoryName}
        </>
      }
      description="The role applies to this category and, through its parent relation, to every document in it."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="member">User</Label>
          <Select id="member" value={userId} onChange={(event) => setUserId(event.target.value)}>
            {DEMO_USERS.map(({ key, name }) => (
              <option key={key} value={key}>
                {name} ({key})
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="role">Role</Label>
          <Select
            id="role"
            value={role}
            onChange={(event) => setRole(event.target.value as CategoryRole)}
          >
            {CATEGORY_ROLES.map((r) => (
              <option key={r} value={r}>
                Category#{r}
              </option>
            ))}
          </Select>
        </div>
        {result && (
          <p
            role={result.ok ? 'status' : 'alert'}
            className={result.ok ? 'text-sm text-allowed' : 'text-sm text-destructive'}
          >
            {result.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={isSaving}>
            Close
          </Button>
          <Button type="submit" disabled={isSaving}>
            {isSaving ? 'Assigning...' : 'Assign role'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
