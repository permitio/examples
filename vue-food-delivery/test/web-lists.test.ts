import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { apiRequest } from '@/lib/request';
import { useMealsStore } from '@/stores/meals';
import { useOrdersStore } from '@/stores/orders';
import { useUserStore } from '@/stores/user';

const { may, request } = vi.hoisted(() => ({
  may: { read: true },
  request: vi.fn<typeof apiRequest>(),
}));
vi.mock('primevue/usetoast', () => ({ useToast: () => ({ add: vi.fn() }) }));
vi.mock('@/lib/request', () => ({ apiRequest: request }));
vi.mock('@/stores/abilities', () => ({
  useAbilitiesStore: () => ({ permit: { check: () => may.read } }),
}));
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });

beforeEach(() => {
  setActivePinia(createPinia());
  may.read = true;
  request.mockReset();
});

describe.each([
  ['meals', '/meals', useMealsStore],
  ['orders', '/orders', useOrdersStore],
] as const)('the %s store', (_name, path, useStore) => {
  it('ignores an answer that arrives after a newer one', async () => {
    let answerFirst = (_result: { ok: true; data: unknown }) => {};
    request.mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)));
    request.mockResolvedValueOnce({ ok: true, data: [{ id: 'newer' }] });
    const store = useStore();

    const first = store.refresh();
    useUserStore().current = 'admin1';
    await store.refresh();
    answerFirst({ ok: true, data: [{ id: 'older' }] });
    await first;

    expect(request.mock.calls.map(([user, , url]) => [user, url])).toEqual([
      ['customer1', path],
      ['admin1', path],
    ]);
    expect(store.all).toEqual([{ id: 'newer' }]);
  });

  it('empties itself, without asking, for a user who may not read it', async () => {
    request.mockResolvedValueOnce({ ok: true, data: [{ id: 'secret' }] });
    const store = useStore();
    await store.refresh();
    may.read = false;

    await store.refresh();

    expect(store.all).toEqual([]);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
