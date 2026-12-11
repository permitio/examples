import type { GetServerSideProps } from 'next';
import { getAuth0 } from '@/lib/auth0';
import { describePermitError, getPermit } from '@/lib/permit';
import { syncUserToPermit } from '@/lib/sync';

/** Shown only if the redirect below does not happen. */
export default function PostLogin() {
  return <p>Syncing with Permit</p>;
}

/**
 * Auth0 sends every user here after login (`signInReturnToPath` in lib/auth0.ts). The page syncs
 * the user and their Auth0 roles to Permit, then redirects to the task list.
 */
export const getServerSideProps: GetServerSideProps = async ({ req }) => {
  const session = await getAuth0().getSession(req);
  if (session === null) {
    return { redirect: { destination: '/auth/login', permanent: false } };
  }
  try {
    await syncUserToPermit(getPermit(), session.user);
  } catch (error) {
    throw new Error(`Syncing ${session.user.sub} to Permit failed: ${describePermitError(error)}`, {
      cause: error,
    });
  }
  return { redirect: { destination: '/', permanent: false } };
};
