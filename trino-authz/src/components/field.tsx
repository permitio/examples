import type { ReactNode } from 'react';

export const inputClass =
  'w-full rounded-md border bg-background px-3 py-2 text-sm outline-none ' +
  'focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

/** Reads a form field as text; FormData answers File for file inputs, which these forms lack. */
export function formText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}
