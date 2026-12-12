import { ElementDemo } from '@/components/ElementDemo';
import { NavigationTabs } from '@/components/NavigationTabs';
import { PermissionChecks } from '@/components/PermissionChecks';
import { PersonaPicker } from '@/components/PersonaPicker';
import { loadElementsContext } from '@/lib/elements-context';
import { OIDC_USER, type Identity } from '@/lib/oidc';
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
  const context = await loadElementsContext();
  const persona = personaFrom(user);
  const identity: Identity =
    user === OIDC_USER && context.oidc !== null
      ? { kind: 'oidc', settings: context.oidc }
      : { kind: 'demo', user: persona.key };
  const selected = identity.kind === 'oidc' ? OIDC_USER : persona.key;
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="mb-2 text-3xl font-bold">{title}</h1>
      <p className="mb-6 text-zinc-500 dark:text-zinc-400">{description}</p>
      <NavigationTabs active={page} user={selected} />
      <PersonaPicker href={href} current={selected} oidc={context.oidc} />
      <ElementDemo
        context={context}
        element={element}
        title={title}
        identity={identity}
        tenant={TENANT.key}
      />
      <PermissionChecks identity={identity} />
    </div>
  );
}
