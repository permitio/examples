import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UI_CHECKS, useAbilitiesStore } from '@/stores/abilities';
import { useUserStore } from '@/stores/user';

const toast = { add: vi.fn() };
vi.mock('primevue/usetoast', () => ({ useToast: () => toast }));

interface Rule {
  action: string;
  subject: string;
  inverted: boolean;
}

/**
 * Stands in for the UI Permissions SDK, which posts to the server with axios. `answer` decides each
 * check for a user; `gate` lets a test hold a load open.
 */
const sdk = vi.hoisted(() => ({
  answer: (_user: string, _action: string, _resource: string): boolean => false,
  gate: undefined as Promise<void> | undefined,
  fail: undefined as Error | undefined,
  loads: [] as string[],
}));

vi.mock('permit-fe-sdk', () => ({
  Permit: ({ loggedInUser }: { loggedInUser: string }) => {
    let rules: Rule[] = [];
    return {
      loggedInUser,
      async loadLocalStateBulk(checks: Array<{ action: string; resource: string }>) {
        sdk.loads.push(`start ${loggedInUser}`);
        await sdk.gate;
        sdk.loads.push(`end ${loggedInUser}`);
        if (sdk.fail) throw sdk.fail;
        rules = checks.map(({ action, resource }) => ({
          action,
          subject: resource,
          inverted: !sdk.answer(loggedInUser, action, resource),
        }));
      },
      check: (action: string, resource: string) =>
        rules.some((rule) => rule.action === action && rule.subject === resource && !rule.inverted),
      getCaslJson: () => rules,
    };
  },
}));

const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
});

beforeEach(() => {
  setActivePinia(createPinia());
  storage.clear();
  toast.add.mockClear();
  sdk.answer = (user, action, resource) =>
    user === 'rider1' && resource === 'Order' && ['read', 'deliver'].includes(action);
  sdk.gate = undefined;
  sdk.fail = undefined;
  sdk.loads = [];
});

describe('the abilities store', () => {
  it('denies everything until the first load', () => {
    const abilities = useAbilitiesStore();

    expect(abilities.permit.check('read', 'Meal', {})).toBe(false);
    expect(abilities.current.can('read', 'Meal')).toBe(false);
  });

  it('loads every UI check for the current user, for permit.check and for CASL', async () => {
    useUserStore().current = 'rider1';
    const abilities = useAbilitiesStore();

    await abilities.refresh();

    expect(abilities.permit.check('deliver', 'Order', {})).toBe(true);
    expect(abilities.permit.check('fulfill', 'Order', {})).toBe(false);
    expect(abilities.current.can('deliver', 'Order')).toBe(true);
    expect(abilities.current.can('create', 'Meal')).toBe(false);
    expect(abilities.current.rules).toHaveLength(UI_CHECKS.length);
  });

  it('ignores an older load that finishes after a user switch', async () => {
    const user = useUserStore();
    const abilities = useAbilitiesStore();
    let open = () => {};
    sdk.gate = new Promise((resolve) => (open = resolve));

    const first = abilities.refresh();
    await vi.waitFor(() => expect(sdk.loads).toEqual(['start customer1']));
    user.current = 'rider1';
    sdk.gate = undefined;
    expect(await abilities.refresh()).toBe(true);
    open();
    expect(await first).toBe(false);

    expect(abilities.current.can('deliver', 'Order')).toBe(true);
    expect(abilities.permit.check('deliver', 'Order', {})).toBe(true);
  });

  it('keeps the answers of the same user until the new ones arrive', async () => {
    useUserStore().current = 'rider1';
    const abilities = useAbilitiesStore();
    await abilities.refresh();
    let open = () => {};
    sdk.gate = new Promise((resolve) => (open = resolve));
    sdk.answer = () => false;

    const again = abilities.refresh();

    expect(abilities.permit.check('deliver', 'Order', {})).toBe(true);
    expect(abilities.current.can('deliver', 'Order')).toBe(true);
    open();
    await again;
    expect(abilities.permit.check('deliver', 'Order', {})).toBe(false);
    expect(abilities.current.can('deliver', 'Order')).toBe(false);
  });

  it('denies everything from a user switch until the new answers arrive', async () => {
    const user = useUserStore();
    user.current = 'rider1';
    const abilities = useAbilitiesStore();
    await abilities.refresh();
    let open = () => {};
    sdk.gate = new Promise((resolve) => (open = resolve));
    user.current = 'customer1';

    const switched = abilities.refresh();

    expect(abilities.permit.check('deliver', 'Order', {})).toBe(false);
    expect(abilities.current.can('deliver', 'Order')).toBe(false);
    open();
    await switched;
  });

  it('shows a failed load and denies everything', async () => {
    useUserStore().current = 'rider1';
    const abilities = useAbilitiesStore();
    await abilities.refresh();
    sdk.fail = new Error('Bulk permission request failed with HTTP 502.');

    await abilities.refresh();

    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'error',
        summary: 'Could not load permissions',
        detail: 'Bulk permission request failed with HTTP 502.',
      }),
    );
    expect(abilities.permit.check('deliver', 'Order', {})).toBe(false);
    expect(abilities.current.can('deliver', 'Order')).toBe(false);
  });

  it('remembers the current user in the browser', async () => {
    useUserStore().current = 'vendor1';
    await Promise.resolve();

    expect(storage.get('food-delivery-user')).toBe('vendor1');
  });
});
