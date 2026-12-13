/** The shapes the API answers with (api/app/main.py). */

export type Level = 'full' | 'masked' | 'name';
export type ResourceType = 'product' | 'document';
export type ShareLevel = 'full' | 'summary';

interface FieldBase {
  name: string;
  label: string;
}

/**
 * One field of a record at the caller's level. A withheld field has no `value`: the API never sends
 * it, and this type makes rendering one a compile error.
 */
export type Field =
  | (FieldBase & { state: 'shown'; value: string })
  | (FieldBase & { state: 'partial'; value: string; note: string; needs: Level })
  | (FieldBase & { state: 'withheld'; needs: Level });

export interface RecordView {
  type: ResourceType;
  key: string;
  label: string;
  level: Level;
  fields: Field[];
}

export interface ProductView extends RecordView {
  type: 'product';
  line: string;
}

export interface Persona {
  key: string;
  name: string;
  job: string;
  attributes: { department: string; lines: string[]; employment: string };
}

export interface ProductPage {
  product: ProductView;
  documents: RecordView[];
}

export interface DocumentPage {
  document: RecordView;
  product_key: string;
  can_share: boolean;
}

export interface Share {
  user: string;
  name: string;
  level: ShareLevel;
}

export interface Source {
  type: ResourceType;
  key: string;
  label: string;
  level: Level;
}

export interface Answer {
  answer: string;
  refused: boolean;
  sources: Source[];
  context: string[];
}
