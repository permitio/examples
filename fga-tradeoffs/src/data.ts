import { readFileSync } from 'node:fs';

/** A patient visit: the object the policy rule filters. */
export interface Visit {
  appointment_id: string;
  practitioner_id: string;
  /** The keys of the visit's diagnoses. */
  diagnosis: string[];
  concealed: boolean;
}

export interface Diagnosis {
  id: string;
  concealment: boolean;
}

export interface Practitioner {
  practitioner_id: string;
  is_advertised: boolean;
}

export interface Dataset {
  Visit: Visit[];
  Diagnosis: Diagnosis[];
  Practitioner: Practitioner[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function list(value: unknown, name: string): Record<string, unknown>[] {
  if (!Array.isArray(value) || !value.every(isRecord))
    throw new Error(`Invalid dataset: ${name} must be a list of objects`);
  return value;
}

function text(item: Record<string, unknown>, field: string, name: string): string {
  const value = item[field];
  if (typeof value !== 'string' || value === '')
    throw new Error(`Invalid dataset: every ${name} needs a non-empty string ${field}`);
  return value;
}

function flag(item: Record<string, unknown>, field: string, name: string): boolean {
  const value = item[field];
  if (typeof value !== 'boolean')
    throw new Error(`Invalid dataset: every ${name} needs a boolean ${field}`);
  return value;
}

/** Checks the shape of data/data.json and returns it typed. Errors name the field at fault. */
export function parseDataset(raw: unknown): Dataset {
  if (!isRecord(raw)) throw new Error('Invalid dataset: expected an object');
  return {
    Visit: list(raw['Visit'], 'Visit').map((item) => {
      const diagnosis = item['diagnosis'];
      if (!Array.isArray(diagnosis) || !diagnosis.every((d) => typeof d === 'string'))
        throw new Error('Invalid dataset: every Visit needs a diagnosis list of keys');
      return {
        appointment_id: text(item, 'appointment_id', 'Visit'),
        practitioner_id: text(item, 'practitioner_id', 'Visit'),
        diagnosis,
        concealed: flag(item, 'concealed', 'Visit'),
      };
    }),
    Diagnosis: list(raw['Diagnosis'], 'Diagnosis').map((item) => ({
      id: text(item, 'id', 'Diagnosis'),
      concealment: flag(item, 'concealment', 'Diagnosis'),
    })),
    Practitioner: list(raw['Practitioner'], 'Practitioner').map((item) => ({
      practitioner_id: text(item, 'practitioner_id', 'Practitioner'),
      is_advertised: flag(item, 'is_advertised', 'Practitioner'),
    })),
  };
}

export function loadDataset(path = new URL('../data/data.json', import.meta.url)): Dataset {
  return parseDataset(JSON.parse(readFileSync(path, 'utf8')));
}

/**
 * The policy rule as plain code, the way the blog post first states it: a visit is readable when it
 * is not concealed, none of its diagnoses is concealed, and its practitioner is advertised. The
 * page shows it next to each approach's answers. A diagnosis or practitioner missing from the data
 * counts as not allowed.
 */
export function ruleAllows(visit: Visit, data: Dataset): boolean {
  const practitioner = data.Practitioner.find((p) => p.practitioner_id === visit.practitioner_id);
  const diagnoses = visit.diagnosis.map((key) => data.Diagnosis.find((d) => d.id === key));
  return (
    !visit.concealed &&
    diagnoses.every((d) => d !== undefined && !d.concealment) &&
    practitioner?.is_advertised === true
  );
}
