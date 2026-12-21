import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Every value a persona must not see, from the records (../data) and the expected levels
 * (../api/e2e/expected_matrix.json). The same rule as the API tests' `forbidden()`: a value hidden
 * on one record but shown on another the persona may see is left out.
 */

type Level = 'full' | 'masked' | 'name' | null;
type Row = Record<string, Level>;

interface Product {
  key: string;
  name: string;
  line: string;
  stage: string;
  description: string;
  age_range: string;
  retail_price: string;
  launch_date: string;
  unit_cost: string;
  margin_pct: string;
  supplier: string;
}

interface Document {
  key: string;
  title: string;
  type: string;
  product: string;
  summary: string;
  body: string;
}

interface Matrix {
  seed: Record<string, Row>;
  changes: Record<string, Record<string, Row>>;
}

const root = resolve(import.meta.dirname, '..', '..');
const read = <T>(path: string): T => JSON.parse(readFileSync(resolve(root, path), 'utf8')) as T;

const products = read<Product[]>('data/products.json');
const documents = read<Document[]>('data/documents.json');
const matrix = read<Matrix>('api/e2e/expected_matrix.json');

export const PRODUCT_KEYS = products.map((p) => p.key);

const MASKED_UP = new Set<Level>(['full', 'masked']);

function pieces(text: string): string[] {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return [text, ...sentences];
}

export function levelsOf(persona: string, change?: string): Row {
  const levels = { ...matrix.seed[persona] };
  if (change) Object.assign(levels, matrix.changes[change]?.[persona] ?? {});
  return levels;
}

export function forbiddenFor(persona: string, change?: string): string[] {
  const levels = levelsOf(persona, change);
  const visible = new Set<string>();
  const hidden = new Set<string>();
  const add = (shown: boolean, values: string[]) => {
    for (const value of values) (shown ? visible : hidden).add(value);
  };
  for (const p of products) {
    const level = levels[p.key] ?? null;
    add(level !== null, [p.name, p.line, p.stage]);
    add(MASKED_UP.has(level), [...pieces(p.description), p.age_range, `$${p.retail_price}`]);
    add(level === 'full', [p.launch_date, `$${p.unit_cost}`, `${p.margin_pct}%`, p.supplier]);
    if (level === 'masked') visible.add(p.launch_date.slice(0, 4));
  }
  for (const d of documents) {
    const level = levels[d.key] ?? null;
    add(level !== null, [d.title]);
    add(MASKED_UP.has(level), pieces(d.summary));
    add(level === 'full', pieces(d.body));
  }
  const shown = [...visible];
  return [...hidden].filter(
    (value) => !visible.has(value) && !shown.some((v) => v.includes(value)),
  );
}
