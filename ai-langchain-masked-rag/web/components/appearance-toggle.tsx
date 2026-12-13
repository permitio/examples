'use client';

import { Moon, Sun } from 'lucide-react';
import { useTransition } from 'react';

import { setAppearance } from '@/app/actions';
import { Button } from '@/components/ui/button';
import type { Appearance } from '@/lib/identity';

export function AppearanceToggle({ appearance }: { appearance: Appearance }) {
  const [pending, startTransition] = useTransition();
  const next = appearance === 'dark' ? 'light' : 'dark';
  return (
    <Button
      variant="ghost"
      size="icon"
      disabled={pending}
      aria-label={`Appearance: ${appearance}. Switch to ${next}.`}
      title="Appearance"
      data-testid="appearance-toggle"
      onClick={() => startTransition(() => setAppearance(next))}
    >
      {appearance === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </Button>
  );
}
