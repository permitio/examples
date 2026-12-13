import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { FieldValue } from '@/components/field-value';
import { LevelBadge } from '@/components/level-badge';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { Field } from '@/lib/types';

function html(field: Field): string {
  return renderToStaticMarkup(
    <TooltipProvider>
      <FieldValue field={field} level="masked" />
    </TooltipProvider>,
  );
}

describe('FieldValue', () => {
  it('draws a withheld field as a locked bar with the reason and no value', () => {
    const field: Field = {
      name: 'unit_cost',
      label: 'Unit cost',
      state: 'withheld',
      needs: 'full',
    };
    const markup = html(field);
    expect(markup).toContain('data-redacted');
    expect(markup).toContain('lucide-lock');
    expect(markup).toContain(
      'aria-label="Hidden at your access level (Masked). Unit cost needs Full access."',
    );
    expect(markup).toContain('tabindex="0"');
  });

  it('has no value to draw for a withheld field', () => {
    const field: Field = { name: 'supplier', label: 'Supplier', state: 'withheld', needs: 'full' };
    // @ts-expect-error A withheld field has no value property.
    expect(field.value).toBeUndefined();
  });

  it('shows a partial value and its note', () => {
    const field: Field = {
      name: 'launch_date',
      label: 'Launch',
      state: 'partial',
      value: '2027',
      note: 'Only the year is shown at your access level.',
      needs: 'full',
    };
    const markup = html(field);
    expect(markup).toContain('2027');
    expect(markup).toContain('year only');
    expect(markup).toContain('Only the year is shown at your access level (Masked).');
  });

  it('shows a shown value as text', () => {
    expect(html({ name: 'age_range', label: 'Age range', state: 'shown', value: '3+' })).toBe(
      '<span>3+</span>',
    );
  });
});

describe('LevelBadge', () => {
  it.each([
    ['full', 'lucide-eye', 'Full'],
    ['masked', 'lucide-eye-off', 'Masked'],
    ['name', 'lucide-tag', 'Name only'],
  ] as const)('shows an icon and a label for %s', (level, icon, label) => {
    const markup = renderToStaticMarkup(<LevelBadge level={level} />);
    expect(markup).toContain(`class="lucide ${icon}`);
    expect(markup).toContain(`>${label}</span>`);
    expect(markup).toContain(`data-level="${level}"`);
  });
});
