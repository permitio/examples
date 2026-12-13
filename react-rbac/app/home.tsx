import { Link } from 'react-router';

export default function Home() {
  return (
    <main className="flex h-screen flex-col items-center justify-center">
      <h1 className="text-6xl font-bold">
        Welcome to <code>TaskFlow</code>!
      </h1>
      <p className="mt-4 text-center text-xl">
        A simple task management app built with React, React Router, TypeScript, and Permit.io.
      </p>
      <Link
        to="/overview"
        className="mt-8 rounded-md bg-blue-500 px-4 py-2 text-lg font-semibold text-white hover:bg-blue-600"
      >
        Dashboard
      </Link>
    </main>
  );
}
