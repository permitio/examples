import { useEffect, useState } from 'react';
import Categories from '@/components/categories';
import Header from '@/components/header';
import { fetchCategories } from '@/lib/api';
import { usePermissions } from '@/lib/permissions';
import { useUser } from '@/lib/user';
import type { CategorySummary } from '#shared/types';

interface Loaded {
  userKey: string;
  categories: CategorySummary[];
  error?: string;
}

/** The categories the current user may list. The server asks the PDP about each one. */
export default function HomePage() {
  const { user } = useUser();
  const { permissionsLoaded, error: permissionsError } = usePermissions();
  const [loaded, setLoaded] = useState<Loaded>();

  useEffect(() => {
    let current = true;
    fetchCategories(user.key).then(
      (categories) => current && setLoaded({ userKey: user.key, categories }),
      (reason: unknown) => {
        const error = reason instanceof Error ? reason.message : String(reason);
        if (current) setLoaded({ userKey: user.key, categories: [], error });
      },
    );
    return () => {
      current = false;
    };
  }, [user.key]);

  const isCurrent = loaded?.userKey === user.key;
  return (
    <>
      <Header />
      <Categories
        categories={isCurrent ? loaded.categories : []}
        isLoading={!isCurrent || !permissionsLoaded}
        error={(isCurrent ? loaded.error : undefined) ?? permissionsError}
      />
    </>
  );
}
