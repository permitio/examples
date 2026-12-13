import Link from 'next/link';
import type { ReactNode } from 'react';
import LogInButton from '@/components/LogInButton';
import MenuDropdown from '@/components/MenuDropdown';
import { useUser } from '@/lib/use-user';

const Layout = ({ children }: { children: ReactNode }) => {
  const { user, loading } = useUser();

  return (
    <div className="min-h-screen max-w-screen-lg mx-auto px-10">
      <nav className="flex justify-between items-center w-full py-4 border-b border-gray-200 mb-16">
        <Link href="/" className="text-2xl font-bold block" aria-label="VotesApp home">
          VotesApp
        </Link>

        {loading ? null : user === null ? (
          <LogInButton />
        ) : (
          <div className="flex items-center gap-4">
            <span className="text-sm text-gray-600" data-testid="signed-in-as">
              @{String(user.user_metadata['user_name'] ?? user.email)}
            </span>
            <MenuDropdown />
          </div>
        )}
      </nav>

      {children}
    </div>
  );
};

export default Layout;
