import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@/app/globals.css';
import { Header } from '@/components/Header';
import { ThemeProvider } from '@/components/ThemeProvider';

export const metadata: Metadata = {
  title: 'Permit Elements demo',
  description: 'Permit Elements embedded in a Next.js app, with a choice of login methods',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <ThemeProvider>
          <Header />
          <main className="mx-auto max-w-5xl px-4 py-10">{children}</main>
        </ThemeProvider>
      </body>
    </html>
  );
}
