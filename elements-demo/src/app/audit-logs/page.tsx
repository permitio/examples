import { ElementPage } from '@/components/ElementPage';

export default async function Page({ searchParams }: PageProps<'/audit-logs'>) {
  const { user } = await searchParams;
  return <ElementPage page="auditLogs" user={user} />;
}
