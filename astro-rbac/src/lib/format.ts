/** A date as en-US shows it, in UTC so the server's time zone doesn't change the day. */
export function formatDate(date: Date | string): string {
  return new Date(date).toLocaleDateString('en-US', { timeZone: 'UTC' });
}
