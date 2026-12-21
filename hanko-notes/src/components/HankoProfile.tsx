'use client';

import AccountCircle from '@mui/icons-material/AccountCircle';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Popover from '@mui/material/Popover';
import Typography from '@mui/material/Typography';
import type { Hanko } from '@teamhanko/hanko-elements';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

/** The primary email of a Hanko user, or their ID when they have no email. */
function displayName(user: Awaited<ReturnType<Hanko['getCurrentUser']>>): string {
  const primary = user.emails?.find((email) => email.is_primary) ?? user.emails?.[0];
  return primary?.address ?? user.user_id;
}

/**
 * The signed-in user's email in the app bar, with Hanko's profile element (passkeys, emails) and a
 * logout button in a popover. Shows nothing without a Hanko session.
 */
export function HankoProfile({ hankoApi }: { hankoApi: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [hanko, setHanko] = useState<Hanko>();
  const [name, setName] = useState<string>();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void import('@teamhanko/hanko-elements')
      .then(({ register }) => register(hankoApi))
      .then(async (result) => {
        if (cancelled) return;
        setHanko(result.hanko);
        const session = await result.hanko.validateSession();
        if (!session.is_valid) {
          setName(undefined);
          return;
        }
        const user = await result.hanko.getCurrentUser();
        if (!cancelled) setName(displayName(user));
      })
      .catch((error: unknown) => {
        console.error('Could not load the Hanko user:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [hankoApi, pathname]);

  const logout = async () => {
    try {
      await hanko?.logout();
    } catch (error) {
      console.error('Hanko logout failed:', error);
    }
    setAnchor(null);
    setName(undefined);
    router.replace('/auth/login');
    router.refresh();
  };

  if (name === undefined) return null;
  return (
    <>
      <Typography variant="body2" sx={{ mr: 1, display: { xs: 'none', sm: 'block' } }}>
        {name}
      </Typography>
      <IconButton
        size="large"
        aria-label="Your account"
        aria-haspopup="dialog"
        onClick={(event) => setAnchor(event.currentTarget)}
        color="inherit"
      >
        <AccountCircle />
      </IconButton>
      <Popover
        open={anchor !== null}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Box sx={{ p: 2, width: 380, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <hanko-profile />
          <Button onClick={() => void logout()} variant="contained">
            Log out
          </Button>
        </Box>
      </Popover>
    </>
  );
}
