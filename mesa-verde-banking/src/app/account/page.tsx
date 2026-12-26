import { redirect } from 'next/navigation';
import { AccountApp } from '@/components/AccountApp';
import { currentUser } from '@/lib/current-user';
import { elementsConfig } from '@/lib/elements-config';

export default async function AccountPage() {
  const user = await currentUser();
  if (user === null) redirect('/');
  return (
    <AccountApp user={{ email: user.email, name: user.name }} elements={await elementsConfig()} />
  );
}
