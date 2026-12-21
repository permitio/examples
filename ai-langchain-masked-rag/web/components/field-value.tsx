'use client';

import { Lock } from 'lucide-react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { partialTooltip, withheldTooltip } from '@/lib/levels';
import type { Field, Level } from '@/lib/types';
import { cn } from '@/lib/utils';

/** A hatched bar in place of a value, focusable, with the reason as its name and tooltip. */
export function Redacted({ reason, className }: { reason: string; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="img"
          tabIndex={0}
          aria-label={reason}
          data-redacted=""
          className={cn(
            'redacted inline-flex h-5 min-w-24 items-center gap-1 rounded-sm px-1.5 align-middle',
            'text-level-masked focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            className,
          )}
        >
          <Lock aria-hidden="true" className="size-3" />
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{reason}</TooltipContent>
    </Tooltip>
  );
}

/** One field's value at the record's level: the text, the reduced text, or a redacted bar. */
export function FieldValue({ field, level }: { field: Field; level: Level }) {
  switch (field.state) {
    case 'shown':
      return <span>{field.value}</span>;
    case 'partial':
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              className="inline-flex items-baseline gap-1.5 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {field.value}
              <span className="text-muted-foreground text-xs">year only</span>
              <span className="sr-only">{partialTooltip(level)}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">{partialTooltip(level)}</TooltipContent>
        </Tooltip>
      );
    case 'withheld':
      return <Redacted reason={withheldTooltip(field.label, level, field.needs)} />;
  }
}

/** The fields as a definition list. */
export function FieldList({
  fields,
  level,
  className,
}: {
  fields: Field[];
  level: Level;
  className?: string;
}) {
  return (
    <dl className={cn('grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm', className)}>
      {fields.map((field) => (
        <div key={field.name} className="contents">
          <dt className="text-muted-foreground">{field.label}</dt>
          <dd className="min-w-0">
            <FieldValue field={field} level={level} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
