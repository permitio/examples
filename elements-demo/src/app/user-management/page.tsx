import { ElementPage } from '@/components/ElementPage';

export default async function Page({ searchParams }: PageProps<'/user-management'>) {
  const { user } = await searchParams;
  return <ElementPage page="userManagement" user={user} />;
}
