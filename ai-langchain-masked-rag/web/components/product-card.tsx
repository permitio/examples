import { Info } from 'lucide-react';
import Link from 'next/link';

import { FieldList } from '@/components/field-value';
import { LevelBadge } from '@/components/level-badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { NAME_ONLY_PRODUCT_TOOLTIP } from '@/lib/levels';
import type { Field, ProductView } from '@/lib/types';

/** Name, line and stage are the card's heading; the rest are its fields. */
const HEADING = new Set(['name', 'line', 'stage']);

function shownValue(fields: Field[], name: string): string {
  const field = fields.find((f) => f.name === name);
  return field && field.state !== 'withheld' ? field.value : '';
}

export function ProductCard({ product }: { product: ProductView }) {
  const stage = shownValue(product.fields, 'stage');
  return (
    <Card data-product={product.key} data-level={product.level} className="gap-3 py-5">
      <CardHeader className="px-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="font-serif text-lg font-normal">
              <Link
                href={`/products/${product.key}`}
                className="hover:text-primary hover:underline underline-offset-4"
              >
                {product.label}
              </Link>
            </CardTitle>
            <p className="text-xs tracking-wide text-muted-foreground uppercase">{stage}</p>
          </div>
          <LevelBadge level={product.level} />
        </div>
      </CardHeader>
      <CardContent className="px-5">
        {product.level === 'name' ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <p
                tabIndex={0}
                className="flex items-center gap-1.5 rounded-sm text-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Info aria-hidden="true" className="size-4 shrink-0" />
                Details are not available at your access level.
                <span className="sr-only">{NAME_ONLY_PRODUCT_TOOLTIP}</span>
              </p>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">{NAME_ONLY_PRODUCT_TOOLTIP}</TooltipContent>
          </Tooltip>
        ) : (
          <FieldList
            fields={product.fields.filter((f) => !HEADING.has(f.name))}
            level={product.level}
            className="grid-cols-[6.5rem_1fr]"
          />
        )}
      </CardContent>
    </Card>
  );
}
