'use client';

import { Share2, X } from 'lucide-react';
import { useState, useTransition } from 'react';

import { shareDocument, unshareDocument, type Result } from '@/app/actions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Persona, Share, ShareLevel } from '@/lib/types';

const SHARE_LABEL: Record<ShareLevel, string> = { summary: 'Summary only', full: 'Full' };

/** Direct shares of one document, for someone who holds `share` on it. */
export function SharingPanel({
  document,
  initialShares,
  people,
}: {
  document: string;
  initialShares: Share[];
  people: Persona[];
}) {
  const [shares, setShares] = useState(initialShares);
  const [user, setUser] = useState('');
  const [level, setLevel] = useState<ShareLevel>('full');
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  function run(call: () => Promise<Result<Share[]>>) {
    startTransition(async () => {
      const result = await call();
      if (result.ok) {
        setShares(result.value);
        setError('');
      } else {
        setError(result.error);
      }
    });
  }

  return (
    <Card className="gap-4 py-5" data-testid="sharing-panel">
      <CardHeader className="px-5">
        <CardTitle className="font-serif text-lg font-normal">Sharing</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5 px-5">
        <div>
          <h3 className="mb-2 font-sans text-sm text-muted-foreground">Shared with</h3>
          {shares.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nobody yet.</p>
          ) : (
            <ul className="space-y-2" data-testid="shares">
              {shares.map((share) => (
                <li key={share.user} data-share={share.user} className="flex items-center gap-3">
                  <span className="text-sm">{share.name}</span>
                  <span className="text-xs text-muted-foreground">{SHARE_LABEL[share.level]}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto"
                    disabled={pending}
                    onClick={() => run(() => unshareDocument(document, share.user))}
                  >
                    <X aria-hidden="true" />
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (user) run(() => shareDocument(document, user, level));
          }}
        >
          <label className="space-y-1 text-sm">
            <span className="block text-muted-foreground">Person</span>
            <Select value={user} onValueChange={setUser}>
              <SelectTrigger className="w-52" aria-label="Person">
                <SelectValue placeholder="Choose a person" />
              </SelectTrigger>
              <SelectContent>
                {people.map((person) => (
                  <SelectItem key={person.key} value={person.key}>
                    {person.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="block text-muted-foreground">Level</span>
            <Select value={level} onValueChange={(value) => setLevel(value as ShareLevel)}>
              <SelectTrigger className="w-40" aria-label="Level">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="summary">{SHARE_LABEL.summary}</SelectItem>
                <SelectItem value="full">{SHARE_LABEL.full}</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <Button type="submit" disabled={pending || !user}>
            <Share2 aria-hidden="true" />
            Share
          </Button>
        </form>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
