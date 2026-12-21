import type { Answer } from '#lib/client';
import type { Action } from '#lib/policy';

/** What the demo page shows after **Learn more**. */
export type CardView = { expanded: boolean; canViewKey: boolean; error: string | null };

export const DENIED_NOTICE = '403: You are Unauthorized to do this!';

/**
 * Asks Permit, through `check`, whether the user may open the card and see its GPG key. The key is
 * only asked about once `view-personal-info` is allowed.
 */
export async function openCard(check: (action: Action) => Promise<Answer>): Promise<CardView> {
  const info = await check('view-personal-info');
  if (info.kind === 'denied') return { expanded: false, canViewKey: false, error: DENIED_NOTICE };
  if (info.kind === 'error') return { expanded: false, canViewKey: false, error: info.message };

  const key = await check('view-gpg-key');
  return {
    expanded: true,
    canViewKey: key.kind === 'allowed',
    error: key.kind === 'error' ? key.message : null,
  };
}
