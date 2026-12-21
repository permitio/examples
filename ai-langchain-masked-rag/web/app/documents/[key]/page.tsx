import Link from 'next/link';

import { FieldValue, Redacted } from '@/components/field-value';
import { LevelBadge } from '@/components/level-badge';
import { SharingPanel } from '@/components/sharing-panel';
import { Card, CardContent } from '@/components/ui/card';
import { api, currentPersona } from '@/lib/api';
import { withheldTooltip } from '@/lib/levels';
import type { DocumentPage, Field, Level, Persona, Share } from '@/lib/types';

function field(fields: Field[], name: string): Field | undefined {
  return fields.find((f) => f.name === name);
}

function Section({ label, value, level }: { label: string; value: Field; level: Level }) {
  return (
    <section className="space-y-2">
      <h2 className="font-sans text-sm text-muted-foreground">{label}</h2>
      {value.state === 'withheld' ? (
        <Redacted
          reason={withheldTooltip(value.label, level, value.needs)}
          className="flex h-24 w-full items-start justify-start p-2"
        />
      ) : (
        <p className="leading-relaxed whitespace-pre-line">{value.value}</p>
      )}
    </section>
  );
}

export default async function DocumentPageView({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const path = `/api/documents/${encodeURIComponent(key)}`;
  const { document, product_key, can_share } = await api<DocumentPage>(path);
  const type = field(document.fields, 'type');
  const product = field(document.fields, 'product');
  const summary = field(document.fields, 'summary');
  const body = field(document.fields, 'body');
  const persona = await currentPersona();
  const [shares, personas] = can_share
    ? await Promise.all([api<Share[]>(`${path}/shares`), api<Persona[]>('/api/personas')])
    : [[], []];
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
      <div className="space-y-6">
        {product ? (
          <Link
            href={`/products/${product_key}`}
            className="text-sm text-muted-foreground hover:text-primary"
          >
            {product.state === 'withheld' ? 'Product' : product.value}
          </Link>
        ) : null}
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="text-3xl">{document.label}</h1>
          <LevelBadge level={document.level} />
        </div>
        {type ? (
          <p className="text-sm text-muted-foreground">
            <FieldValue field={type} level={document.level} />
          </p>
        ) : null}
        <Card className="py-5">
          <CardContent className="space-y-6 px-5">
            {summary ? <Section label="Summary" value={summary} level={document.level} /> : null}
            {body ? <Section label="Body" value={body} level={document.level} /> : null}
          </CardContent>
        </Card>
      </div>
      {can_share ? (
        <SharingPanel
          document={document.key}
          initialShares={shares}
          people={personas.filter((p) => p.key !== persona)}
        />
      ) : null}
    </div>
  );
}
