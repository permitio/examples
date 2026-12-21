import type { NextApiRequest, NextApiResponse } from 'next';
import { middleware } from 'supertokens-node/framework/express';
import { superTokensNextWrapper } from 'supertokens-node/nextjs';
import { ensureSuperTokensInit } from '#lib/supertokens';

/** SuperTokens' own API under /api/auth: sign-up, sign-in, sign-out and session refresh. */
export default async function superTokens(req: NextApiRequest, res: NextApiResponse) {
  ensureSuperTokensInit();
  await superTokensNextWrapper(
    async (next) => {
      // The Pages Router request and response are Node's, which the Express adapter accepts.
      await middleware()(req as never, res as never, next);
    },
    req,
    res,
  );
  if (!res.writableEnded) res.status(404).json({ message: 'Not found' });
}
