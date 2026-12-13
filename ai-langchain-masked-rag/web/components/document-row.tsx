import { FileText, Lock } from 'lucide-react';
import Link from 'next/link';

import { FieldValue } from '@/components/field-value';
import { LevelBadge } from '@/components/level-badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { NAME_ONLY_DOCUMENT_TOOLTIP } from '@/lib/levels';
import type { RecordView } from '@/lib/types';

export function DocumentRow({ document }: { document: RecordView }) {
  const summary = document.fields.find((f) => f.name === 'summary');
  const type = document.fields.find((f) => f.name === 'type');
  if (document.level === 'name') {
    return (
      <li data-document={document.key} data-level="name" className="flex items-center gap-3 py-3">
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              className="flex items-center gap-2 rounded-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Lock aria-hidden="true" className="size-4" />
              {document.label}
              <span className="sr-only">{NAME_ONLY_DOCUMENT_TOOLTIP}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">{NAME_ONLY_DOCUMENT_TOOLTIP}</TooltipContent>
        </Tooltip>
        <LevelBadge level="name" className="ml-auto" />
      </li>
    );
  }
  return (
    <li data-document={document.key} data-level={document.level} className="flex gap-3 py-3">
      <FileText aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 space-y-1">
        <Link
          href={`/documents/${document.key}`}
          className="font-medium hover:text-primary hover:underline underline-offset-4"
        >
          {document.label}
        </Link>
        {type?.state === 'shown' ? (
          <span className="ml-2 text-xs text-muted-foreground">{type.value}</span>
        ) : null}
        {summary ? (
          <p className="text-sm text-muted-foreground">
            <FieldValue field={summary} level={document.level} />
          </p>
        ) : null}
      </div>
      <LevelBadge level={document.level} className="ml-auto self-start" />
    </li>
  );
}
