import { RefreshCwIcon, UserIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { badgeColor, displayName, NO_ROLE_EFFECT, ROLE_EFFECTS } from '@/lib/display';
import type { DemoUser } from '@/lib/types';

interface UserSwitcherProps {
  users: DemoUser[] | null;
  error: string | null;
  current: string | null;
  onPick: (key: string) => void;
  onRefresh: () => void;
}

export function UserSwitcher({ users, error, current, onPick, onRefresh }: UserSwitcherProps) {
  const currentUser = users?.find((user) => user.key === current);
  const effects = currentUser?.roles.map((role) => ROLE_EFFECTS[role] ?? `Role ${role}.`) ?? [];

  return (
    <Card className="p-6">
      <div className="mb-4 flex items-center justify-between gap-4">
        <div>
          <h2 className="font-semibold">Query as</h2>
          <p className="text-sm text-muted-foreground">
            The users of your Permit environment. The app sends the key as the Trino user.
          </p>
        </div>
        <Button variant="outline" size="icon" onClick={onRefresh} aria-label="Reload users">
          <RefreshCwIcon className={cn(users === null && error === null && 'animate-spin')} />
        </Button>
      </div>

      {error !== null && <p className="text-sm text-rose-700">Could not load users: {error}</p>}
      {users?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          The environment has no users. Run setup (docker compose run --rm setup).
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {users?.map((user) => (
          <Button
            key={user.key}
            variant={user.key === current ? 'default' : 'outline'}
            onClick={() => onPick(user.key)}
            aria-pressed={user.key === current}
          >
            <UserIcon />
            {displayName(user)}
            {user.roles.map((role) => (
              <span
                key={role}
                className={cn('rounded-full border px-2 text-xs font-semibold', badgeColor(role))}
              >
                {role}
              </span>
            ))}
          </Button>
        ))}
      </div>

      {currentUser && (
        <p className="mt-4 rounded-lg bg-indigo-50 px-4 py-3 text-sm text-indigo-950">
          <span className="font-mono font-semibold">{currentUser.key}</span>
          {': '}
          {effects.length > 0 ? effects.join(' ') : NO_ROLE_EFFECT}
        </p>
      )}
    </Card>
  );
}
