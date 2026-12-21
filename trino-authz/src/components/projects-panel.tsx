'use client';

import { FolderKanbanIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Field, formText, inputClass } from '@/components/field';
import type { NoticeMessage } from '@/components/notice';
import { Notice } from '@/components/notice';
import { RowsState } from '@/components/rows-state';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Sheet } from '@/components/ui/sheet';
import { cn } from '@/lib/cn';
import { badgeColor } from '@/lib/display';
import { PROJECT_STATUSES, type Project, type ProjectInput, type ProjectStatus } from '@/lib/types';
import type { Rows } from '@/lib/use-rows';

interface ProjectsPanelProps {
  rows: Rows<Project>;
  /** Create and update throw the API's error, which the form shows. Delete reports its own. */
  onCreate: (input: ProjectInput) => Promise<void>;
  onUpdate: (id: number, input: ProjectInput) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  toNotice: (error: unknown) => NoticeMessage;
}

type Editing = { mode: 'closed' } | { mode: 'create' } | { mode: 'edit'; project: Project };

export function ProjectsPanel(props: ProjectsPanelProps) {
  const { rows, onCreate, onUpdate, onDelete, toNotice } = props;
  const [editing, setEditing] = useState<Editing>({ mode: 'closed' });
  const [formError, setFormError] = useState<NoticeMessage | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<Project | null>(null);

  const open = (next: Editing) => {
    setFormError(null);
    setEditing(next);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input: ProjectInput = {
      name: formText(form, 'name'),
      description: formText(form, 'description'),
      status: formText(form, 'status') as ProjectStatus,
    };
    setSaving(true);
    try {
      if (editing.mode === 'edit') await onUpdate(editing.project.id, input);
      else await onCreate(input);
      setEditing({ mode: 'closed' });
    } catch (error) {
      setFormError(toNotice(error));
    } finally {
      setSaving(false);
    }
  };

  const project = editing.mode === 'edit' ? editing.project : null;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <FolderKanbanIcon className="size-5 text-indigo-600" />
          <div>
            <h2 className="font-semibold">Projects</h2>
            <p className="font-mono text-xs text-muted-foreground">
              trino_table_postgresql_public_projects
            </p>
          </div>
        </div>
        <Button size="sm" onClick={() => open({ mode: 'create' })}>
          <PlusIcon />
          New project
        </Button>
      </CardHeader>

      <RowsState rows={rows} what="projects">
        {(projects) => (
          <ul className="divide-y">
            {projects.map((item) => (
              <li key={item.id} className="flex items-start gap-4 px-6 py-4">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="font-medium">{item.name}</p>
                  {item.description && (
                    <p className="text-sm text-muted-foreground">{item.description}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={cn('rounded-full border px-2 py-0.5', badgeColor(item.status))}
                    >
                      {item.status}
                    </span>
                    <span className="text-muted-foreground">by {item.createdBy}</span>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Edit ${item.name}`}
                  onClick={() => open({ mode: 'edit', project: item })}
                >
                  <PencilIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-rose-600"
                  aria-label={`Delete ${item.name}`}
                  onClick={() => setDeleting(item)}
                >
                  <Trash2Icon />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </RowsState>

      <Sheet
        open={editing.mode !== 'closed'}
        title={project ? 'Edit project' : 'New project'}
        description="Saved with an INSERT or UPDATE through Trino, as the current user."
        onClose={() => setEditing({ mode: 'closed' })}
      >
        <form
          key={project?.id ?? 'new'}
          onSubmit={(event) => void submit(event)}
          className="grid gap-4"
        >
          {formError && <Notice message={formError} />}
          <Field label="Name">
            <input
              name="name"
              required
              maxLength={200}
              defaultValue={project?.name}
              className={inputClass}
            />
          </Field>
          <Field label="Description">
            <textarea
              name="description"
              rows={3}
              maxLength={2000}
              defaultValue={project?.description ?? ''}
              className={inputClass}
            />
          </Field>
          <Field label="Status">
            <select name="status" defaultValue={project?.status ?? 'active'} className={inputClass}>
              {PROJECT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </Field>
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </form>
      </Sheet>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete ${deleting?.name ?? 'project'}?`}
        description="Runs DELETE through Trino as the current user. Its tasks go with it."
        confirmLabel="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting !== null) void onDelete(deleting.id);
          setDeleting(null);
        }}
      />
    </Card>
  );
}
