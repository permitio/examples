import { describe, expect, it } from 'vitest';
import { sqlId, sqlNullableString, sqlString, sqlTimestamp } from '@/lib/sql';

describe('sqlString', () => {
  it('quotes and doubles single quotes', () => {
    expect(sqlString("O'Brien's")).toBe("'O''Brien''s'");
    expect(sqlString("'); DROP TABLE projects; --")).toBe("'''); DROP TABLE projects; --'");
  });
});

describe('sqlNullableString', () => {
  it('is NULL for empty or missing values', () => {
    expect(sqlNullableString('')).toBe('NULL');
    expect(sqlNullableString(null)).toBe('NULL');
    expect(sqlNullableString(undefined)).toBe('NULL');
    expect(sqlNullableString('a')).toBe("'a'");
  });
});

describe('sqlId', () => {
  it('accepts positive integers as numbers or digits', () => {
    expect(sqlId(7)).toBe('7');
    expect(sqlId('42')).toBe('42');
  });

  it.each([0, -1, 1.5, '1 OR 1=1', '01', '', null, undefined, '12345678901', Number.NaN])(
    'rejects %j',
    (value) => {
      expect(() => sqlId(value)).toThrow(RangeError);
    },
  );
});

describe('sqlTimestamp', () => {
  it('writes a UTC timestamp literal', () => {
    expect(sqlTimestamp(new Date('2026-12-11T09:08:07.006Z'))).toBe(
      "TIMESTAMP '2026-12-11 09:08:07.006'",
    );
  });
});
