/**
 * Literals for the SQL the API routes send to Trino. Trino's REST protocol has no bound parameters,
 * so every value goes into the statement as a checked literal.
 */

/** A string literal, with single quotes doubled. */
export function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/** A string literal, or NULL for an empty or missing value. */
export function sqlNullableString(value: string | null | undefined): string {
  return value === null || value === undefined || value === '' ? 'NULL' : sqlString(value);
}

/** A positive integer literal; anything else (`1 OR 1=1`, `-1`, `1.5`) throws. */
export function sqlId(value: unknown): string {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^[1-9]\d{0,9}$/.test(text)) {
    throw new RangeError(`Not a valid id: ${JSON.stringify(value)}`);
  }
  return text;
}

/**
 * A timestamp literal in UTC. The PostgreSQL connector only runs an UPDATE whose assignments are
 * constants, so the routes send the time as a literal rather than `CURRENT_TIMESTAMP`.
 */
export function sqlTimestamp(date: Date): string {
  return `TIMESTAMP '${date.toISOString().replace('T', ' ').replace('Z', '')}'`;
}
