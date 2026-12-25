import { Code } from '@/components/Code';
import { SOURCES } from '@/lib/sources';

/** A file of the app, as it is. */
export function Source({ of }: { of: keyof typeof SOURCES }) {
  const { file, code } = SOURCES[of];
  return <Code file={file}>{code}</Code>;
}
