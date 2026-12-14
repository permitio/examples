/** The error's message, with the status and body of a Permit API error. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const response = (err as { response?: { status?: unknown; data?: unknown } }).response;
  if (response === undefined) return err.message || err.name;
  const body = response.data === undefined ? '' : ` ${JSON.stringify(response.data).slice(0, 500)}`;
  return `${err.message || err.name} (HTTP ${String(response.status)})${body}`;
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
