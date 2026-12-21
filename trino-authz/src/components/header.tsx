import { DatabaseZapIcon, ExternalLinkIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

const LINKS = [
  { label: 'Policy editor', href: 'https://app.permit.io/policy-editor' },
  { label: 'Audit log', href: 'https://app.permit.io/audit-log' },
];

export function Header() {
  return (
    <header className="border-b bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-5">
        <div className="flex items-center gap-3">
          <div className="rounded-lg bg-indigo-600 p-2 text-white">
            <DatabaseZapIcon className="size-6" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              Trino authorization with Permit
            </h1>
            <p className="text-sm text-muted-foreground">
              Every query runs in Trino as the user you pick; Trino asks the Permit PDP first.
            </p>
          </div>
        </div>
        <nav className="flex gap-2">
          {LINKS.map(({ label, href }) => (
            <Button key={href} variant="outline" size="sm" asChild>
              <a href={href} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon />
                {label}
              </a>
            </Button>
          ))}
        </nav>
      </div>
    </header>
  );
}
