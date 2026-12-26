'use client';

import { decodeJwt } from 'jose';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { Choice } from '@/components/Choice';
import { ErrorPanel } from '@/components/ErrorPanel';
import { Picker } from '@/components/Pickers';
import { Source } from '@/components/Source';
import { approveInvitation, invitationErrorText } from '@/elements/invitation';
import type { PermitEnvironment } from '@/lib/elements-context';
import { PAGES } from '@/lib/pages';
import { findPersona, PERSONAS } from '@/lib/personas';
import { hrefWith } from '@/lib/selection';
import { demoUserJwt } from '@/lib/sign-in';

/** The page that an invitation links to. The invited user is signed in, and accepts it here. */
export function InvitePage(environment: PermitEnvironment) {
  const query = useSearchParams();
  const inviteCode = query.get('invite_code') ?? '';
  const invited = PERSONAS.find(({ isInvited }) => isInvited);
  const user = (findPersona(query.get('user')) ?? invited)?.key ?? '';
  return (
    <>
      <Picker label="Signed in as">
        {PERSONAS.map(({ key, firstName, lastName, isInvited }) => (
          <Choice
            key={key}
            href={`/invite?${new URLSearchParams({ invite_code: inviteCode, user: key }).toString()}`}
            selected={key === user}
            title={`${firstName} ${lastName}`}
          >
            {isInvited ? 'The invited user' : 'Permit refuses another user'}
          </Choice>
        ))}
      </Picker>
      <Source of="invitation" />
      <Acceptance key={user} user={user} inviteCode={inviteCode} {...environment} />
    </>
  );
}

type State =
  | { status: 'idle' | 'sending' }
  | { status: 'accepted'; user: string }
  | { status: 'failed'; error: unknown };

function Acceptance({
  user,
  inviteCode,
  envId,
  deployment,
}: PermitEnvironment & { user: string; inviteCode: string }) {
  const [state, setState] = useState<State>({ status: 'idle' });

  const accept = async () => {
    setState({ status: 'sending' });
    try {
      const token = await demoUserJwt(user);
      const email = String(decodeJwt(token)['email']);
      const approved = await approveInvitation({ inviteCode, email, token, envId, deployment });
      setState({ status: 'accepted', user: approved.key });
    } catch (error) {
      setState({ status: 'failed', error });
    }
  };

  return (
    <>
      <Button onClick={() => void accept()} disabled={state.status === 'sending'}>
        Accept the invitation
      </Button>
      {state.status === 'accepted' ? (
        <p role="status" className="mt-4 text-sm">
          Welcome, {state.user}. You have a role now:{' '}
          <Link href={hrefWith(PAGES.userManagement.href, { user })} className="underline">
            open User Management
          </Link>
          .
        </p>
      ) : null}
      {state.status === 'failed' ? (
        <div className="mt-4 space-y-2">
          <p className="text-sm">{invitationErrorText(state.error)}</p>
          <ErrorPanel error={state.error} />
        </div>
      ) : null}
    </>
  );
}
