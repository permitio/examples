import AppBar from '@mui/material/AppBar';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import { AppRouterCacheProvider } from '@mui/material-nextjs/v16-appRouter';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import '@/app/globals.css';
import { HankoProfile } from '@/components/HankoProfile';
import { Providers } from '@/components/Providers';
import { hankoApiUrl } from '@/lib/config';

export const metadata: Metadata = {
  title: 'Hanko Notes',
  description: 'A Permit.io example: Hanko passkey sign-in with RBAC and ABAC on notes',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // HANKO_API_URL is read when the page is requested, so one image works with any Hanko project.
  await connection();
  const hankoApi = hankoApiUrl();
  return (
    <html lang="en">
      <body>
        <AppRouterCacheProvider>
          <Providers>
            <AppBar position="static" elevation={0}>
              <Toolbar>
                <Typography variant="h6" component="div" sx={{ flexGrow: 1, fontWeight: 600 }}>
                  Hanko Notes
                </Typography>
                {hankoApi === undefined ? null : <HankoProfile hankoApi={hankoApi} />}
              </Toolbar>
            </AppBar>
            {children}
          </Providers>
        </AppRouterCacheProvider>
      </body>
    </html>
  );
}
