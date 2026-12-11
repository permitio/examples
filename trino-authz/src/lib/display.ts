import type { DemoUser } from '@/lib/types';

export function displayName(user: DemoUser): string {
  const name = `${user.firstName} ${user.lastName}`.trim();
  return name === '' ? user.email || user.key : name;
}

/** What each role of setup/policy.ts lets its user do, shown next to the user switcher. */
export const ROLE_EFFECTS: Record<string, string> = {
  admin: 'Every project and task, full descriptions; may create, edit and delete.',
  editor: 'Every project and task; may create and edit. The role has no DeleteFromTable.',
  viewer:
    'Row filters: active projects only, no to-do tasks. Column masks: descriptions cut to 10 ' +
    'characters. Read only.',
};

export const NO_ROLE_EFFECT = 'No role in Permit: Trino refuses every query (ExecuteQuery).';

const NEUTRAL = 'bg-slate-100 text-slate-700 border-slate-200';

const BADGE_COLORS: Record<string, string> = {
  admin: 'bg-rose-100 text-rose-800 border-rose-200',
  editor: 'bg-sky-100 text-sky-800 border-sky-200',
  viewer: 'bg-amber-100 text-amber-800 border-amber-200',
  active: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  planning: 'bg-amber-100 text-amber-800 border-amber-200',
  completed: NEUTRAL,
  todo: NEUTRAL,
  in_progress: 'bg-sky-100 text-sky-800 border-sky-200',
  done: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  low: NEUTRAL,
  medium: 'bg-amber-100 text-amber-800 border-amber-200',
  high: 'bg-orange-100 text-orange-800 border-orange-200',
  urgent: 'bg-rose-100 text-rose-800 border-rose-200',
};

export function badgeColor(value: string): string {
  return BADGE_COLORS[value] ?? NEUTRAL;
}
