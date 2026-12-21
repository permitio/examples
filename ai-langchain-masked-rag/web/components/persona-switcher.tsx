'use client';

import { Check, ChevronDown, UserRound } from 'lucide-react';
import { useTransition } from 'react';

import { setPersona } from '@/app/actions';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Persona } from '@/lib/types';

function Chips({ persona }: { persona: Persona }) {
  const { department, lines, employment } = persona.attributes;
  return (
    <span className="flex flex-wrap gap-1">
      {[department, ...lines, employment].map((value) => (
        <span
          key={value}
          className="rounded-sm border border-border bg-muted px-1.5 py-px font-mono text-[11px] text-muted-foreground"
        >
          {value}
        </span>
      ))}
    </span>
  );
}

/** The demo identity: who the policy sees. Not authentication. */
export function PersonaSwitcher({ personas, current }: { personas: Persona[]; current: string }) {
  const [pending, startTransition] = useTransition();
  const active = personas.find((p) => p.key === current);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          className="gap-2"
          disabled={pending}
          data-testid="persona-switcher"
        >
          <UserRound aria-hidden="true" />
          <span className="text-left">
            <span className="block text-sm leading-tight">{active?.name ?? current}</span>
            <span className="block text-xs leading-tight text-muted-foreground">{active?.job}</span>
          </span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel>View as</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {personas.map((persona) => (
          <DropdownMenuItem
            key={persona.key}
            data-persona={persona.key}
            className="items-start gap-3 py-2"
            onSelect={() => startTransition(() => setPersona(persona.key))}
          >
            <Check
              aria-hidden="true"
              className={persona.key === current ? 'mt-0.5' : 'invisible mt-0.5'}
            />
            <span className="flex flex-col gap-1">
              <span className="text-sm font-medium">{persona.name}</span>
              <span className="text-xs text-muted-foreground">{persona.job}</span>
              <Chips persona={persona} />
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
