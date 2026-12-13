import { Outlet, useNavigation, useSearchParams } from 'react-router';
import { roleLabel, users, type UserProps } from '~/data/users';

/** What the dashboard's pages get from the layout through `useOutletContext()`. */
export interface DashboardContext {
  user: UserProps;
}

const NAV = ['Overview', 'Projects', 'Tasks', 'Team', 'Reports', 'Settings'] as const;

const initials = (name: string) =>
  name
    .split(' ')
    .map((part) => part.charAt(0))
    .join('');

/**
 * The signed-in user stands in for your auth: the header's picker keeps the choice in the `user`
 * query parameter (`/overview?user=jane.doe@taskflow.com`), and the first user is the default. In a
 * real app, take the user from your session.
 */
function useCurrentUser(): [UserProps, (id: string) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const id = searchParams.get('user');
  const user = users.find((candidate) => candidate.id === id) ?? users[0];
  if (!user) throw new Error('app/data/users.ts has no users');
  return [user, (next) => setSearchParams({ user: next })];
}

export default function Layout() {
  const navigation = useNavigation();
  const isNavigating = Boolean(navigation.location);
  const [user, setUser] = useCurrentUser();

  return (
    <div className="flex h-screen bg-gray-100">
      <div className="w-64 bg-white shadow-md">
        <div className="border-b p-4">
          <h1 className="text-xl font-bold">TaskFlow</h1>
        </div>
        <nav className="p-2" aria-label="Sections">
          <ul className="space-y-2">
            {NAV.map((item) => (
              <li
                key={item}
                className={`block rounded p-2 ${item === 'Overview' ? 'bg-gray-200' : 'hover:bg-gray-200'}`}
              >
                {item}
              </li>
            ))}
          </ul>
        </nav>
      </div>

      <div className="flex flex-1 flex-col overflow-hidden">
        <header className="bg-white shadow-md">
          <div className="flex items-center justify-between p-4">
            <div className="text-lg font-semibold">Welcome to TaskFlow</div>
            <div className="flex items-center space-x-3">
              <label className="flex items-center gap-2 text-sm text-gray-600">
                Signed in as
                <select
                  className="rounded border border-gray-300 bg-white px-2 py-1 text-gray-900"
                  value={user.id}
                  onChange={(event) => setUser(event.target.value)}
                >
                  {users.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name} ({roleLabel(candidate.role)})
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-col text-right text-sm">
                <span>{user.name}</span>
                <span className="font-medium text-neutral-500">{roleLabel(user.role)}</span>
              </div>
              <div
                className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-gray-400 bg-gray-300 font-semibold text-gray-700"
                aria-hidden="true"
              >
                {initials(user.name)}
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4">
          {isNavigating && (
            <div className="absolute inset-0 flex items-center justify-center">
              <svg className="h-8 w-8 animate-spin text-blue-600" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </div>
          )}
          <Outlet context={{ user } satisfies DashboardContext} />
        </main>
      </div>
    </div>
  );
}
