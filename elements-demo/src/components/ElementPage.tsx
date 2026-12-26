import { ElementStep } from '@/components/ElementStep';
import { IdentityStep } from '@/components/IdentityStep';
import { LoginStep } from '@/components/LoginStep';
import { LogoutStep } from '@/components/LogoutStep';
import { NavigationTabs } from '@/components/NavigationTabs';
import { PermissionChecks } from '@/components/PermissionChecks';
import { LoginMethodPicker, ScopePicker, TenantPicker, UserPicker } from '@/components/Pickers';
import { PAGES, type PageKey } from '@/lib/pages';

export function ElementPage({ page }: { page: PageKey }) {
  const { title, description } = PAGES[page];
  return (
    <>
      <h1 className="mb-2 text-3xl font-bold">{title}</h1>
      <p className="mb-6 text-zinc-500 dark:text-zinc-400">{description}</p>
      <NavigationTabs active={page} />
      <UserPicker />
      <TenantPicker />
      {page === 'userManagement' || page === 'accessRequest' ? <ScopePicker /> : null}
      <LoginMethodPicker />
      <IdentityStep />
      <LoginStep />
      <ElementStep page={page} />
      <LogoutStep />
      <PermissionChecks />
    </>
  );
}
