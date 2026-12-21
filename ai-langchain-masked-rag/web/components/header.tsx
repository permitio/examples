import Link from 'next/link';

import { AppearanceToggle } from '@/components/appearance-toggle';
import { PersonaSwitcher } from '@/components/persona-switcher';
import type { Appearance } from '@/lib/identity';
import type { Persona } from '@/lib/types';

export function Header({
  personas,
  persona,
  appearance,
}: {
  personas: Persona[];
  persona: string;
  appearance: Appearance;
}) {
  return (
    <header className="border-b border-border bg-card/60">
      <div className="mx-auto flex max-w-6xl items-center gap-8 px-6 py-3">
        <Link href="/" className="font-serif text-xl tracking-tight">
          Dapplewren Toy Co.
        </Link>
        <nav className="flex gap-5 text-sm">
          <Link href="/" className="hover:text-primary hover:underline underline-offset-4">
            Products
          </Link>
          <Link href="/assistant" className="hover:text-primary hover:underline underline-offset-4">
            Assistant
          </Link>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <PersonaSwitcher personas={personas} current={persona} />
          <AppearanceToggle appearance={appearance} />
        </div>
      </div>
    </header>
  );
}
