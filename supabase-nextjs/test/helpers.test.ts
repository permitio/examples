import { describe, expect, it } from 'vitest';
import {
  calculateTotalVotes,
  endOfDay,
  filledOptions,
  getCountdown,
  hasExpired,
  voteCount,
} from '@/helpers';

const NOW = new Date('2026-06-01T12:00:00Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function inFuture(ms: number): string {
  return new Date(NOW.getTime() + ms).toISOString();
}

describe('getCountdown', () => {
  it.each([
    [14 * DAY, '2w left'],
    [7 * DAY, '1w left'],
    [7 * DAY - 1, '6d left'],
    [DAY, '1d left'],
    [DAY - 1, '23h left'],
    [HOUR, '1h left'],
    [HOUR - 1, '59m left'],
    [MINUTE, '1m left'],
    [1, '0m left'],
  ])('shows %i ms left as %s', (ms, expected) => {
    expect(getCountdown(inFuture(ms), NOW)).toBe(expected);
  });

  it.each([0, -1, -DAY])('shows a poll %i ms past its end as expired', (ms) => {
    expect(getCountdown(inFuture(ms), NOW)).toBe('Expired');
  });

  it('treats an unreadable date as expired', () => {
    expect(getCountdown('not a date', NOW)).toBe('Expired');
  });
});

describe('hasExpired', () => {
  it('is false before the end and true from the end on', () => {
    expect(hasExpired(inFuture(1), NOW)).toBe(false);
    expect(hasExpired(inFuture(0), NOW)).toBe(true);
    expect(hasExpired('not a date', NOW)).toBe(true);
  });
});

describe('vote counts', () => {
  it('reads the embedded count, and zero when PostgREST sends none', () => {
    expect(voteCount({ votes: [{ count: 3 }] })).toBe(3);
    expect(voteCount({ votes: [] })).toBe(0);
  });

  it('adds up the options, including one without a count', () => {
    const options = [
      { id: 'a', text: 'A', votes: [{ count: 2 }] },
      { id: 'b', text: 'B', votes: [] },
      { id: 'c', text: 'C', votes: [{ count: 5 }] },
    ];
    expect(calculateTotalVotes(options)).toBe(7);
    expect(calculateTotalVotes([])).toBe(0);
  });
});

describe('endOfDay', () => {
  it('is the last millisecond of that day in local time', () => {
    const end = new Date(endOfDay('2026-03-14'));
    expect([end.getFullYear(), end.getMonth(), end.getDate()]).toEqual([2026, 2, 14]);
    expect([end.getHours(), end.getMinutes(), end.getSeconds()]).toEqual([23, 59, 59]);
  });

  it.each(['', '2026-3-14', '2026-02-30', '14/03/2026', 'tomorrow'])('rejects %j', (value) => {
    expect(() => endOfDay(value)).toThrow('Not a date');
  });
});

describe('filledOptions', () => {
  it('trims the options and drops the empty ones', () => {
    expect(filledOptions([' Red ', '', '  ', 'Blue'])).toEqual(['Red', 'Blue']);
    expect(filledOptions([])).toEqual([]);
  });
});
