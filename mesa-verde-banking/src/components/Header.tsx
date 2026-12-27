import Link from 'next/link';
import { SignOutButton } from '@/components/SignOutButton';
import { currentUser } from '@/lib/current-user';
import { elementsConfig } from '@/lib/elements-config';

export async function Header() {
  const user = await currentUser();
  return (
    <header className="flex h-[70px] items-center justify-between gap-4 bg-gray-100 px-4">
      <Link href="/" className="flex shrink-0 flex-col items-center">
        <span className="text-xl text-slate-700">MESA VERDE</span>
        <span className="text-lg text-slate-600">Bank and Trust</span>
      </Link>
      {user === null ? null : (
        <div className="flex min-w-0 flex-col items-end sm:flex-row sm:items-center sm:gap-4">
          <span className="max-w-full truncate text-sm text-slate-700 sm:text-base">
            {user.email}
          </span>
          <SignOutButton elements={await elementsConfig()} />
        </div>
      )}
    </header>
  );
}
