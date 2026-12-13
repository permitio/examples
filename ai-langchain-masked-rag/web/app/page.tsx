import { ProductCard } from '@/components/product-card';
import { api } from '@/lib/api';
import { LINE_LABEL } from '@/lib/levels';
import type { ProductView } from '@/lib/types';

export default async function ProductsPage() {
  const products = await api<ProductView[]>('/api/products');
  const lines = [...new Set(products.map((p) => p.line))];
  return (
    <div className="space-y-10">
      <div>
        <h1 className="text-3xl">Products</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Each product at your access level. Switch persona to see the same catalog as someone else.
        </p>
      </div>
      {lines.map((line) => (
        <section key={line} aria-labelledby={`line-${line}`} className="space-y-4">
          <h2 id={`line-${line}`} className="text-xl">
            {LINE_LABEL[line] ?? line}
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            {products
              .filter((p) => p.line === line)
              .map((product) => (
                <ProductCard key={product.key} product={product} />
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}
