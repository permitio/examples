import type { Level } from '@/lib/types';

export const LEVEL_LABEL: Record<Level, string> = {
  full: 'Full',
  masked: 'Masked',
  name: 'Name only',
};

export const LINE_LABEL: Record<string, string> = {
  plush: 'Plush',
  kites: 'Kites',
  games: 'Games',
};

/** The tooltip of a withheld field, e.g. "Unit cost needs Full access." */
export function withheldTooltip(label: string, level: Level, needs: Level): string {
  return `Hidden at your access level (${LEVEL_LABEL[level]}). ${label} needs ${LEVEL_LABEL[needs]} access.`;
}

export function partialTooltip(level: Level): string {
  return (
    `Only the year is shown at your access level (${LEVEL_LABEL[level]}). ` +
    'The exact date needs Full access.'
  );
}

export const NAME_ONLY_PRODUCT_TOOLTIP =
  'You can see that this product exists. Its details need Masked or Full access.';
export const NAME_ONLY_DOCUMENT_TOOLTIP =
  'You can see that this document exists. Ask the product lead to share it.';
