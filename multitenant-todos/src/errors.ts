/** The error's message, with the status and body of a Permit API error. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const response = (err as { response?: { status?: unknown; data?: unknown } }).response;
  if (response === undefined) return err.message || err.name;
  const body = response.data === undefined ? '' : ` ${JSON.stringify(response.data).slice(0, 500)}`;
  return `${err.message || err.name} (HTTP ${String(response.status)})${body}`;
}

/** The HTTP status of a Permit API error, if it is one. */
export function statusOf(err: unknown): number | undefined {
  const status = (err as { response?: { status?: unknown } } | undefined)?.response?.status;
  return typeof status === 'number' ? status : undefined;
}

/** A request the app refuses, with the status and message it answers. */
export class HttpError extends Error {
  override name = 'HttpError';
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Permit could not answer or refused a write. The app answers 502. */
export class PermitError extends Error {
  override name = 'PermitError';
  constructor(what: string, cause: unknown) {
    super(`${what}: ${describeError(cause).replace(/\s+/g, ' ').trim()}`, { cause });
  }
}

/** Runs one Permit call, turning any failure into a PermitError that names the call. */
export async function permitCall<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw new PermitError(what, err);
  }
}
