import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SOURCES } from '@/lib/sources';

it('shows each file under its own name', () => {
  for (const { file, code } of Object.values(SOURCES)) {
    expect(code, file).toBe(readFileSync(join(import.meta.dirname, '../..', file), 'utf8'));
  }
});
