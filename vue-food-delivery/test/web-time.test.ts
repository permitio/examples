import { describe, expect, it } from 'vitest';
import { formatTime } from '@/lib/time';

const now = new Date(2026, 11, 11, 14, 30);
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

describe('formatTime', () => {
  it.each([
    [0, 'Just now'],
    [1, '1 min ago'],
    [59, '59 mins ago'],
  ])('%i minutes ago reads %s', (minutes, expected) => {
    expect(formatTime(ago(minutes), now)).toBe(expected);
  });

  it('names today and yesterday by day, and older days by date', () => {
    expect(formatTime(new Date(2026, 11, 11, 9, 5).toISOString(), now)).toBe('Today · 09:05 AM');
    expect(formatTime(new Date(2026, 11, 10, 23, 40).toISOString(), now)).toBe(
      'Yesterday · 11:40 PM',
    );
    expect(formatTime(new Date(2026, 10, 8, 9, 5).toISOString(), now)).toBe('08 Nov 26 · 09:05 AM');
  });
});
