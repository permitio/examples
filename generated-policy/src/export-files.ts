import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { OpaModule } from '#src/opa';

export interface ExportFile {
  /** Relative to the folder it is written to. */
  path: string;
  content: string;
}

const PACKAGE = /^\s*package\s+([\w.]+)/m;

/**
 * The keys of the PDP's data document that are rules evaluated by the policy, or OPA's own, rather
 * than data Permit sent.
 */
const NOT_PERMIT_DATA = new Set(['permit', 'system']);

/**
 * How Permit spells a key in Rego names and file names: each character other than a letter or a
 * digit becomes `_` and its hex code, so `finance_team` is `finance_5fteam`.
 */
export function encodeKey(key: string): string {
  return key.replace(/[^A-Za-z0-9]/g, (c) => `_${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
}

/**
 * The modules Permit's policy is made of, as files named by their module id. Modules in the
 * `system` package are left out: they are the PDP's own OPA settings, and its `system.authz` holds
 * the PDP's API key.
 */
export function policyFiles(modules: readonly OpaModule[]): ExportFile[] {
  const files: ExportFile[] = [];
  for (const { id, raw } of modules) {
    const pkg = PACKAGE.exec(raw)?.[1];
    if (pkg === undefined) throw new Error(`Module ${id} has no package line`);
    if (pkg === 'system' || pkg.startsWith('system.')) continue;
    const segments = id.split('/');
    if (!id.endsWith('.rego') || segments.some((s) => s === '' || s === '.' || s === '..'))
      throw new Error(`Module id ${JSON.stringify(id)} is not a relative .rego path`);
    files.push({ path: id, content: raw.endsWith('\n') ? raw : `${raw}\n` });
  }
  return files.toSorted((a, b) => a.path.localeCompare(b.path));
}

/** The condition set keys whose generated module is not among the files. */
export function missingConditionSets(files: readonly ExportFile[], keys: readonly string[]) {
  const paths = new Set(files.map((f) => f.path));
  return keys.filter((key) => !paths.has(`permit/generated/conditionset/${encodeKey(key)}.rego`));
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(sorted);
    const primitive = items.every((v) => typeof v === 'string' || typeof v === 'number');
    return primitive ? items.toSorted((a, b) => String(a).localeCompare(String(b))) : items;
  }
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value).toSorted(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(entries.map(([k, v]) => [k, sorted(v)]));
}

/**
 * The data Permit sent the PDP (users, roles, condition sets and their rules), as one JSON file.
 * Keys and lists of names are sorted, so an export of the same policy gives the same file.
 */
export function dataFile(data: Record<string, unknown>): ExportFile {
  const permitData = Object.fromEntries(
    Object.entries(data).filter(([key]) => !NOT_PERMIT_DATA.has(key)),
  );
  return { path: 'data.json', content: `${JSON.stringify(sorted(permitData), null, 2)}\n` };
}

/** Stops the export when any file holds the API key or anything that looks like a Permit key. */
export function assertNoSecrets(files: readonly ExportFile[], apiKey: string): void {
  for (const { path, content } of files) {
    if (content.includes(apiKey) || /permit_key_[A-Za-z0-9]/.test(content))
      throw new Error(`${path} holds a Permit API key; nothing was written`);
  }
}

/** Replaces everything in `dir` with the files. */
export async function replaceFolder(dir: string, files: readonly ExportFile[]): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const entry of await readdir(dir)) await rm(join(dir, entry), { recursive: true });
  for (const { path, content } of files) {
    const target = join(dir, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}
