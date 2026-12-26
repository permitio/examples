import { LogoutPage } from '@/components/LogoutPage';
import { WithElements } from '@/components/WithElements';

export default function Page() {
  return (
    <>
      <h1 className="mb-2 text-3xl font-bold">Log out after a reload</h1>
      <WithElements>
        {({ envId, deployment }) => <LogoutPage envId={envId} deployment={deployment} />}
      </WithElements>
    </>
  );
}
