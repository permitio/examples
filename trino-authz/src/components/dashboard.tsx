'use client';

import { useState } from 'react';
import { Notice, type NoticeMessage } from '@/components/notice';
import { ProjectsPanel } from '@/components/projects-panel';
import { TasksPanel } from '@/components/tasks-panel';
import { UserSwitcher } from '@/components/user-switcher';
import { api, ApiError } from '@/lib/client';
import type { ProjectInput, TaskInput, TaskUpdate } from '@/lib/types';
import { useLoaded } from '@/lib/use-rows';

/** An API error as a notice: a 403 is Trino's deny, with the reason Trino gave. */
function toNotice(error: unknown): NoticeMessage {
  if (error instanceof ApiError) {
    const kind = error.status === 403 ? 'denied' : 'error';
    return { kind, text: error.message, details: error.details };
  }
  return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
}

const loadUsers = () => api.users();

export function Dashboard() {
  const users = useLoaded('users', loadUsers);
  const [picked, setPicked] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);

  const userList = users.loaded.state === 'ready' ? users.loaded.value : null;
  const current = picked ?? userList?.[0]?.key ?? null;
  const projects = useLoaded(current, api.projects.list);
  const tasks = useLoaded(current, api.tasks.list);

  const pick = (key: string) => {
    setNotice(null);
    setPicked(key);
  };

  /** Runs a write as the current user, then reloads both tables (a project delete drops tasks). */
  const write = async (run: (user: string) => Promise<unknown>, done: string) => {
    if (current === null) return;
    await run(current);
    setNotice({ kind: 'success', text: done });
    projects.reload();
    tasks.reload();
  };

  /** A delete has no form to show its error in, so it goes to the notice. */
  const remove = async (run: (user: string) => Promise<unknown>, done: string) => {
    try {
      await write(run, done);
    } catch (error) {
      setNotice(toNotice(error));
    }
  };

  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-6 py-6">
      <UserSwitcher
        users={userList}
        error={
          users.loaded.state === 'failed' || users.loaded.state === 'denied'
            ? users.loaded.reason
            : null
        }
        current={current}
        onPick={pick}
        onRefresh={users.reload}
      />
      {notice && <Notice message={notice} onClose={() => setNotice(null)} />}
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <ProjectsPanel
          rows={projects.loaded}
          toNotice={toNotice}
          onCreate={(input: ProjectInput) =>
            write((user) => api.projects.create(user, input), 'Project created')
          }
          onUpdate={(id: number, input: ProjectInput) =>
            write((user) => api.projects.update(user, id, input), 'Project updated')
          }
          onDelete={(id: number) =>
            remove((user) => api.projects.remove(user, id), 'Project deleted')
          }
        />
        <TasksPanel
          rows={tasks.loaded}
          projects={projects.loaded.state === 'ready' ? projects.loaded.value : []}
          toNotice={toNotice}
          onCreate={(input: TaskInput) =>
            write((user) => api.tasks.create(user, input), 'Task created')
          }
          onUpdate={(id: number, input: TaskUpdate) =>
            write((user) => api.tasks.update(user, id, input), 'Task updated')
          }
          onDelete={(id: number) => remove((user) => api.tasks.remove(user, id), 'Task deleted')}
        />
      </div>
    </main>
  );
}
