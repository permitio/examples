import { ChevronRight, FolderOpen } from 'lucide-react';
import { Link } from 'react-router';
import { Select } from '@/components/ui/fields';
import { useUser } from '@/lib/user';
import { DEMO_USERS } from '#shared/demo';

/** The app bar: the app's name, where you are, and the demo's user switcher. */
export default function Header({ currentPage }: { currentPage?: string | undefined }) {
  const { user, setUser } = useUser();
  return (
    <header className="w-full border-b bg-white shadow-sm md:h-16">
      <div className="mx-auto flex h-full max-w-7xl flex-wrap items-center justify-between gap-y-2 px-4 py-2 md:flex-nowrap md:py-0">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm">
          <Link to="/" className="flex items-center gap-2 text-xl font-semibold hover:opacity-80">
            <FolderOpen className="h-6 w-6 text-primary" />
            Document Manager
          </Link>
          {currentPage && (
            <>
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
              <span className="font-medium">{currentPage}</span>
            </>
          )}
        </nav>
        <div className="flex items-center gap-3">
          <label
            htmlFor="user-switcher"
            className="text-sm whitespace-nowrap text-muted-foreground"
          >
            Signed in as
          </label>
          <Select
            id="user-switcher"
            className="w-64"
            value={user.key}
            onChange={(event) => setUser(event.target.value)}
          >
            {DEMO_USERS.map(({ key, name }) => (
              <option key={key} value={key}>
                {name} ({key})
              </option>
            ))}
          </Select>
        </div>
      </div>
    </header>
  );
}
