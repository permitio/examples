import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';

import '@/app/globals.css';
import { Header } from '@/components/header';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api, currentPersona } from '@/lib/api';
import { APPEARANCE_COOKIE, appearanceFrom } from '@/lib/identity';
import type { Persona } from '@/lib/types';

export const metadata: Metadata = {
  title: 'Dapplewren Toy Co.',
  description: 'Partial access to records, and a LangChain assistant that keeps to it.',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const appearance = appearanceFrom((await cookies()).get(APPEARANCE_COOKIE)?.value);
  const persona = await currentPersona();
  const personas = await api<Persona[]>('/api/personas');
  return (
    <html lang="en" className={appearance === 'dark' ? 'dark' : undefined}>
      <body className="min-h-screen">
        <TooltipProvider delayDuration={150}>
          <Header personas={personas} persona={persona} appearance={appearance} />
          <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
        </TooltipProvider>
      </body>
    </html>
  );
}
