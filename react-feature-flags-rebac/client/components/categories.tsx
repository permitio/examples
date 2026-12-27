import { useAbility } from '@casl/react';
import { AlertCircle, FileText, Folder, Lock, Search } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Input } from '@/components/ui/fields';
import type { AppAbility } from '@/lib/permit';
import { CATEGORIES } from '#shared/demo';
import type { CategorySummary } from '#shared/types';

const CARD = 'flex h-48 flex-col justify-between rounded-lg border bg-white p-6 shadow-sm';

function CategoryCard({ category }: { category: CategorySummary }) {
  return (
    <div className={`${CARD} transition-shadow hover:shadow-md`} data-testid="category-card">
      <Folder className="mx-auto h-12 w-12 text-primary" />
      <h3 className="text-center text-xl font-semibold">{category.name}</h3>
      <div className="flex items-center justify-between">
        <span className="flex items-center text-sm text-muted-foreground">
          <FileText className="mr-1 h-4 w-4" />
          {category.documentCount} {category.documentCount === 1 ? 'document' : 'documents'}
        </span>
        <Link
          to={`/categories/${category.id}`}
          className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted"
        >
          View Documents
        </Link>
      </div>
    </div>
  );
}

/** A category the PDP denied list-documents on: the UI knows it exists, but not what is in it. */
function LockedCard({ id, name }: { id: string; name: string }) {
  return (
    <div className={`${CARD} border-dashed bg-muted/50`} data-testid="locked-category">
      <Lock className="mx-auto h-12 w-12 text-muted-foreground" />
      <h3 className="text-center text-xl font-semibold text-muted-foreground">{name}</h3>
      <p className="text-center text-xs text-muted-foreground">
        No access: Permit denies <code>list-documents</code> on <code>Category:{id}</code>
      </p>
    </div>
  );
}

interface CategoriesProps {
  categories: CategorySummary[];
  isLoading: boolean;
  error: string | undefined;
}

export default function Categories({ categories, isLoading, error }: CategoriesProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const ability = useAbility<AppAbility>();

  const matches = (name: string) => name.toLowerCase().includes(searchTerm.toLowerCase());
  const filtered = categories.filter((category) => matches(category.name));
  // Feature flag: a category the user may not list shows as locked instead of disappearing.
  const locked = CATEGORIES.filter(
    ({ id, name }) => ability.cannot('list-documents', `Category:${id}`) && matches(name),
  );

  return (
    <main className="mx-auto max-w-7xl px-4 py-8">
      <div className="mb-8 flex flex-col items-center text-center">
        <h1 className="mb-2 text-4xl font-bold">Document Categories</h1>
        <p className="mb-4 text-xl text-muted-foreground">
          {/* Unknown until both answers are in. The space keeps the line's height. */}
          {isLoading || error
            ? '\u00a0'
            : `${categories.length} of ${CATEGORIES.length} categories open to you`}
        </p>
        <div className="relative w-full max-w-md">
          <Input
            type="search"
            placeholder="Search categories..."
            aria-label="Search categories"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            className="pl-10"
          />
          <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        </div>
      </div>

      {error ? (
        <div className="flex h-64 flex-col items-center justify-center text-center text-destructive">
          <AlertCircle className="mb-4 h-12 w-12" />
          <p>{error}</p>
        </div>
      ) : isLoading ? (
        <p className="text-center text-muted-foreground">Loading categories...</p>
      ) : (
        <div className="grid grid-cols-1 gap-6 p-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((category) => (
            <CategoryCard key={category.id} category={category} />
          ))}
          {locked.map(({ id, name }) => (
            <LockedCard key={id} id={id} name={name} />
          ))}
        </div>
      )}
    </main>
  );
}
