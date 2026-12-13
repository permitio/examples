import { Eye, EyeOff, Tag, type LucideIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { LEVEL_LABEL } from '@/lib/levels';
import type { Level } from '@/lib/types';
import { cn } from '@/lib/utils';

const ICON: Record<Level, LucideIcon> = { full: Eye, masked: EyeOff, name: Tag };
const COLOUR: Record<Level, string> = {
  full: 'bg-level-full',
  masked: 'bg-level-masked',
  name: 'bg-level-name',
};

/** The access level as an icon and a label, never by colour alone. */
export function LevelBadge({ level, className }: { level: Level; className?: string }) {
  const Icon = ICON[level];
  return (
    <Badge data-level={level} className={cn(COLOUR[level], 'text-level-foreground', className)}>
      <Icon aria-hidden="true" />
      {LEVEL_LABEL[level]}
    </Badge>
  );
}
