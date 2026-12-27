/** Code or JSON. With `file`, the content of that file of the app. */
export function Code({ children, file }: { children: string; file?: string }) {
  return (
    <figure className="mb-4">
      {file === undefined ? null : (
        <figcaption className="mb-1 font-mono text-xs wrap-anywhere text-zinc-500">
          {file}
        </figcaption>
      )}
      <pre className="overflow-x-auto rounded bg-zinc-100 p-3 text-xs dark:bg-zinc-800">
        <code>{children.trimEnd()}</code>
      </pre>
    </figure>
  );
}
