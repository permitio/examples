import { ElementDemo } from '@/components/ElementDemo';
import { NavigationTabs } from '@/components/NavigationTabs';
import { PermissionChecks } from '@/components/PermissionChecks';
import { PersonaPicker } from '@/components/PersonaPicker';
import { loadElementsContext } from '@/lib/elements-context';
import { PAGES, type PageKey } from '@/lib/pages';
import { personaFrom, TENANT } from '@/lib/personas';

export async function ElementPage({
  page,
  user,
}: {
  page: PageKey;
  user: string | string[] | undefined;
}) {
  const { href, title, description, element } = PAGES[page];
  const persona = personaFrom(user);
  const context = await loadElementsContext();
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="mb-2 text-3xl font-bold">{title}</h1>
      <p className="mb-6 text-zinc-500 dark:text-zinc-400">{description}</p>
      <NavigationTabs active={page} user={persona.key} />
      <PersonaPicker href={href} current={persona} />
      <ElementDemo
        context={context}
        element={element}
        title={title}
        user={persona.key}
        tenant={TENANT.key}
      />
      <PermissionChecks user={persona.key} />
    </div>
  );
}
