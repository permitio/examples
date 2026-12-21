export function Code({ children }: { children: string }) {
  return (
    <pre className="mb-4 overflow-x-auto rounded bg-zinc-100 p-3 text-xs dark:bg-zinc-800">
      <code>{children}</code>
    </pre>
  );
}
