/** A row of `polls` with its vote count, as the poll lists select it. */
export interface PollProps {
  id: string;
  question: string;
  expires_at: string;
  creator_name: string;
  created_by: string;
  votes: { count: number }[];
}

export interface OptionProps {
  id: string;
  text: string;
  votes: { count: number }[];
}

/** A poll with its options and their vote counts, as the poll page selects it. */
export interface ViewPollProps {
  id: string;
  question: string;
  created_by: string;
  created_at: string;
  expires_at: string;
  creator_name: string;
  options: OptionProps[];
}

/** The columns the poll lists select: the poll and the count of its votes. */
export const POLL_LIST_COLUMNS =
  'id, question, expires_at, creator_name, created_by, votes (count)';

/** The vote count of a poll or an option, from PostgREST's embedded `votes (count)`. */
export function voteCount(row: { votes: { count: number }[] }): number {
  return row.votes[0]?.count ?? 0;
}

/** The total number of votes over a poll's options. */
export function calculateTotalVotes(options: OptionProps[]): number {
  return options.reduce((total, option) => total + voteCount(option), 0);
}

/**
 * The time left until a poll expires, in its largest whole unit: "2w left", "3d left", "5h left",
 * "45m left", or "Expired" once the time has passed.
 */
export function getCountdown(expiresAt: string, now: Date = new Date()): string {
  const diffMs = new Date(expiresAt).getTime() - now.getTime();
  if (!(diffMs > 0)) return 'Expired';

  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const days = Math.floor(diffMs / day);
  if (days >= 7) return `${Math.floor(days / 7)}w left`;
  if (days > 0) return `${days}d left`;
  const hours = Math.floor(diffMs / hour);
  if (hours > 0) return `${hours}h left`;
  return `${Math.floor(diffMs / minute)}m left`;
}

/** Whether a poll has expired. */
export function hasExpired(expiresAt: string, now: Date = new Date()): boolean {
  return !(new Date(expiresAt).getTime() > now.getTime());
}

/**
 * The end of the given day (YYYY-MM-DD from a date input) in the user's time zone, as an ISO
 * timestamp. A poll that expires "on" a day stays open through that day.
 *
 * @throws when the value is not a date.
 */
export function endOfDay(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) throw new Error(`Not a date: ${date}`);
  const [, year, month, day] = match.map(Number);
  const end = new Date(year ?? 0, (month ?? 1) - 1, day ?? 1, 23, 59, 59, 999);
  if (Number.isNaN(end.getTime()) || end.getDate() !== day) throw new Error(`Not a date: ${date}`);
  return end.toISOString();
}

/** The poll options the user filled in, trimmed, without empty ones. */
export function filledOptions(options: string[]): string[] {
  return options.map((option) => option.trim()).filter((option) => option !== '');
}
