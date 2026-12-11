import { Permit } from 'permitio';
import { permitSettings } from '@/lib/config';

let client: Permit | undefined;

/**
 * The app's Permit client: checks go to the PDP, user syncs go to Permit's API. The SDK's own
 * logger is off because every caller reports the errors it gets (see `describePermitError`).
 */
export function getPermit(): Permit {
  client ??= new Permit({ ...permitSettings(), log: { level: 'silent' } });
  return client;
}

interface ErrorWithResponse {
  response?: { status?: unknown; data?: unknown };
}

/** The HTTP status of a failed Permit API call, or undefined for other errors. */
export function permitStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error)) return undefined;
  const status = (error as ErrorWithResponse).response?.status;
  return typeof status === 'number' ? status : undefined;
}

/** Permit's explanation of a failed API call, falling back to the error's own message. */
export function describePermitError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const data = (error as ErrorWithResponse).response?.data;
    if (typeof data === 'object' && data !== null && 'message' in data) {
      return String(data.message);
    }
  }
  return error instanceof Error ? error.message : String(error);
}
