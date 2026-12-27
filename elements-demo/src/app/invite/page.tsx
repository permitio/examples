import { InvitePage } from '@/components/InvitePage';
import { WithElements } from '@/components/WithElements';

export default function Page() {
  return (
    <>
      <h1 className="mb-2 text-3xl font-bold">Accept an invitation</h1>
      <p className="mb-6 text-zinc-500 dark:text-zinc-400">
        An invitation gives a role in a tenant to a user whom Permit doesn&apos;t know yet. Setup
        printed the link of Erin&apos;s, which has the invite_code.
      </p>
      <WithElements>
        {({ envId, deployment }) => <InvitePage envId={envId} deployment={deployment} />}
      </WithElements>
    </>
  );
}
