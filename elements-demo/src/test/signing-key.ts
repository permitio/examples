import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateSigningKey, type SigningKey } from '@/lib/jwt';

/** A fresh signing key in a temporary file, with JWT_SIGNING_KEY_PATH pointing at it. */
export async function useTemporarySigningKey(): Promise<{ key: SigningKey; path: string }> {
  const key = await generateSigningKey();
  const path = join(mkdtempSync(join(tmpdir(), 'elements-demo-')), 'key.json');
  writeFileSync(path, JSON.stringify(key), { mode: 0o600 });
  process.env['JWT_SIGNING_KEY_PATH'] = path;
  return { key, path };
}

/** A path where no signing key is, for JWT_SIGNING_KEY_PATH. */
export function missingSigningKeyPath(): string {
  return join(mkdtempSync(join(tmpdir(), 'elements-demo-')), 'missing', 'key.json');
}
