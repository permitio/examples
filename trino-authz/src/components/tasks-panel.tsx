'use client';

import { ListChecksIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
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
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type Project,
  type Task,
  type TaskInput,
  type TaskPriority,
  type TaskStatus,
  type TaskUpdate,
} from '@/lib/types';
import type { Rows } from '@/lib/use-rows';

interface TasksPanelProps {
  rows: Rows<Task>;
  /** The projects the current user sees, for the project names and the new-task picker. */
  projects: Project[];
  /** Create and update throw the API's error, which the form shows. Delete reports its own. */
  onCreate: (input: TaskInput) => Promise<void>;
  onUpdate: (id: number, input: TaskUpdate) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  toNotice: (error: unknown) => NoticeMessage;
}

type Editing = { mode: 'closed' } | { mode: 'create' } | { mode: 'edit'; task: Task };

function readTask(form: FormData): TaskUpdate {
  return {
    title: formText(form, 'title'),
    description: formText(form, 'description'),
    status: formText(form, 'status') as TaskStatus,
    priority: formText(form, 'priority') as TaskPriority,
    assignedTo: formText(form, 'assignedTo'),
  };
}

export function TasksPanel(props: TasksPanelProps) {
  const { rows, projects, onCreate, onUpdate, onDelete, toNotice } = props;
  const [editing, setEditing] = useState<Editing>({ mode: 'closed' });
  const [formError, setFormError] = useState<NoticeMessage | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));

  const open = (next: Editing) => {
    setFormError(null);
    setEditing(next);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    try {
      if (editing.mode === 'edit') {
        await onUpdate(editing.task.id, readTask(form));
      } else {
        await onCreate({ projectId: Number(formText(form, 'projectId')), ...readTask(form) });
      }
      setEditing({ mode: 'closed' });
    } catch (error) {
      setFormError(toNotice(error));
    } finally {
      setSaving(false);
    }
  };

  const task = editing.mode === 'edit' ? editing.task : null;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <ListChecksIcon className="size-5 text-indigo-600" />
          <div>
            <h2 className="font-semibold">Tasks</h2>
            <p className="font-mono text-xs text-muted-foreground">
              trino_table_postgresql_public_tasks
            </p>
          </div>
        </div>
        <Button size="sm" onClick={() => open({ mode: 'create' })}>
          <PlusIcon />
          New task
        </Button>
      </CardHeader>

      <RowsState rows={rows} what="tasks">
        {(tasks) => (
          <ul className="divide-y">
            {tasks.map((item) => (
              <li key={item.id} className="flex items-start gap-4 px-6 py-4">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="font-medium">{item.title}</p>
                  {item.description && (
                    <p className="text-sm text-muted-foreground">{item.description}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={cn('rounded-full border px-2 py-0.5', badgeColor(item.status))}
                    >
                      {item.status}
                    </span>
                    <span
                      className={cn('rounded-full border px-2 py-0.5', badgeColor(item.priority))}
                    >
                      {item.priority}
                    </span>
                    <span className="text-muted-foreground">
                      {projectNames.get(item.projectId) ?? `project ${item.projectId}`}
                      {item.assignedTo && ` · ${item.assignedTo}`}
                    </span>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Edit ${item.title}`}
                  onClick={() => open({ mode: 'edit', task: item })}
                >
                  <PencilIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-rose-600"
                  aria-label={`Delete ${item.title}`}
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
        title={task ? 'Edit task' : 'New task'}
        description="Saved with an INSERT or UPDATE through Trino, as the current user."
        onClose={() => setEditing({ mode: 'closed' })}
      >
        <form
          key={task?.id ?? 'new'}
          onSubmit={(event) => void submit(event)}
          className="grid gap-4"
        >
          {formError && <Notice message={formError} />}
          {task === null && (
            <Field label="Project">
              <select name="projectId" required className={inputClass}>
                <option value="">Pick a project</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Title">
            <input
              name="title"
              required
              maxLength={300}
              defaultValue={task?.title}
              className={inputClass}
            />
          </Field>
          <Field label="Description">
            <textarea
              name="description"
              rows={3}
              maxLength={2000}
              defaultValue={task?.description ?? ''}
              className={inputClass}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status">
              <select name="status" defaultValue={task?.status ?? 'todo'} className={inputClass}>
                {TASK_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Priority">
              <select
                name="priority"
                defaultValue={task?.priority ?? 'medium'}
                className={inputClass}
              >
                {TASK_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {priority}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Assigned to">
            <input
              name="assignedTo"
              maxLength={100}
              defaultValue={task?.assignedTo ?? ''}
              className={inputClass}
            />
          </Field>
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </form>
      </Sheet>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete ${deleting?.title ?? 'task'}?`}
        description="Runs DELETE through Trino as the current user."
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
