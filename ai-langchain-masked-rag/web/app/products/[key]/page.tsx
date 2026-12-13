import Link from 'next/link';

import { DocumentRow } from '@/components/document-row';
import { FieldList } from '@/components/field-value';
import { LevelBadge } from '@/components/level-badge';
import { Card, CardContent } from '@/components/ui/card';
import { api } from '@/lib/api';
import type { ProductPage } from '@/lib/types';

export default async function ProductPageView({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const { product, documents } = await api<ProductPage>(`/api/products/${encodeURIComponent(key)}`);
  return (
    <div className="space-y-8">
      <Link href="/" className="text-sm text-muted-foreground hover:text-primary">
        Products
      </Link>
      <div className="flex items-center gap-4">
        <h1 className="text-3xl">{product.label}</h1>
        <LevelBadge level={product.level} />
      </div>
      <Card className="py-5">
        <CardContent className="px-5">
          <FieldList fields={product.fields} level={product.level} />
        </CardContent>
      </Card>
      <section aria-labelledby="documents" className="space-y-2">
        <h2 id="documents" className="text-xl">
          Documents
        </h2>
        {documents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No documents at your access level.</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card px-5">
            {documents.map((document) => (
              <DocumentRow key={document.key} document={document} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
