import { createMongoAbility, type MongoAbility } from '@casl/ability';
import { Permit, type ActionResourceSchema, type PermitCheckSchema } from 'permit-fe-sdk';
import { defineStore } from 'pinia';
import { useToast } from 'primevue/usetoast';
import { shallowRef } from 'vue';
import { useUserStore } from '@/stores/user';

/** Every action and resource the UI shows or hides something for. */
export const UI_CHECKS: readonly ActionResourceSchema[] = [
  { action: 'create', resource: 'Meal' },
  { action: 'read', resource: 'Meal' },
  { action: 'delete', resource: 'Meal' },
  { action: 'create', resource: 'Order' },
  { action: 'read', resource: 'Order' },
  { action: 'fulfill', resource: 'Order' },
  { action: 'assign-rider', resource: 'Order' },
  { action: 'deliver', resource: 'Order' },
];

/** The server endpoint that answers permit-fe-sdk's bulk request (server/abilities.ts). */
const backendUrl = '/api/abilities';

/**
 * What the current user may do, asked once per user. `permit.check(action, resource, {})` reads a
 * stored answer without calling the server; `current` holds the same answers as a CASL ability.
 */
export const useAbilitiesStore = defineStore('abilities', () => {
  const user = useUserStore();
  const toast = useToast();
  // Until the first load, every check answers false.
  const permit = shallowRef<PermitCheckSchema>(Permit({ loggedInUser: user.current, backendUrl }));
  const current = shallowRef<MongoAbility>(createMongoAbility());

  const load = async () => {
    const loaded = Permit({ loggedInUser: user.current, backendUrl });
    loaded.reset();
    try {
      await loaded.loadLocalStateBulk([...UI_CHECKS]);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      toast.add({ severity: 'error', summary: 'Could not load permissions', detail, life: 12000 });
    }
    // permit-fe-sdk keeps its answers where Vue cannot see them change. Replacing the client
    // re-renders every component that checks.
    permit.value = loaded;
    current.value = createMongoAbility(loaded.getCaslJson().map((rule) => ({ ...rule })));
  };

  // permit-fe-sdk keeps one set of answers for the whole page, so loads run one at a time. A load
  // that failed does not stop the next one.
  let queue = Promise.resolve();

  /** Asks the server again what the current user may do. */
  const refresh = () => (queue = queue.then(load, load));

  return { current, permit, refresh };
});
