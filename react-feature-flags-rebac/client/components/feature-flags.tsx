import { useAbility } from '@casl/react';
import { Check, X } from 'lucide-react';
import type { AppAbility } from '@/lib/permit';
import type { Document } from '#shared/types';

interface Flag {
  label: string;
  action: string;
  resource: string;
}

/**
 * The feature flags of this page for the current user, as the PDP answered them. Each one turns a
 * control on the page on or off.
 */
export function FeatureFlags({
  categoryId,
  documents,
}: {
  categoryId: string;
  documents: Document[];
}) {
  const ability = useAbility<AppAbility>();
  const first = documents[0];
  const flags: Flag[] = [
    { label: 'Create document', action: 'create-document', resource: `Category:${categoryId}` },
    { label: 'Manage members', action: 'manage-members', resource: `Category:${categoryId}` },
    ...(first
      ? [{ label: 'Edit documents', action: 'edit', resource: `Document:${first.id}` }]
      : []),
  ];

  return (
    <section aria-label="Feature flags" className="mb-6 rounded-lg border bg-white p-4">
      <h2 className="mb-3 text-sm font-semibold text-muted-foreground">
        Feature flags for you (permitState / CASL)
      </h2>
      <ul className="flex flex-wrap gap-3">
        {flags.map(({ label, action, resource }) => {
          const on = ability.can(action, resource);
          return (
            <li
              key={label}
              data-flag={action}
              data-on={on}
              className={`flex items-center gap-2 rounded-full border px-3 py-1 text-sm ${
                on ? 'border-allowed/40 bg-allowed/10' : 'bg-muted text-muted-foreground'
              }`}
            >
              {on ? <Check className="h-4 w-4 text-allowed" /> : <X className="h-4 w-4" />}
              {label}
              <code className="text-xs text-muted-foreground">
                {action} on {resource}
              </code>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
