import { ElementPage } from '@/components/ElementPage';

export default async function Page({ searchParams }: PageProps<'/access-request'>) {
  const { user } = await searchParams;
  return <ElementPage page="accessRequest" user={user} />;
}
