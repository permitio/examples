import { describe, expect, it } from 'vitest';
import { DeliveryLog } from '#src/deliveries';

describe('DeliveryLog', () => {
  it('keeps the latest deliveries, newest first, up to its limit', () => {
    const log = new DeliveryLog(2);
    for (const n of [1, 2, 3])
      log.add({ type: 'direct.member.create', subject: `m${n}`, outcome: 'ok', ok: true });
    expect(log.list().map((d) => d.subject)).toEqual(['m3', 'm2']);
  });

  it('returns a copy', () => {
    const log = new DeliveryLog();
    log.add({ type: 't', subject: 's', outcome: 'o', ok: false }, new Date(0));
    (log.list() as unknown[]).pop();
    expect(log.list()).toEqual([
      { at: '1970-01-01T00:00:00.000Z', type: 't', subject: 's', outcome: 'o', ok: false },
    ]);
  });
});
