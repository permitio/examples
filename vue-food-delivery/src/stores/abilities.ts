import { createMongoAbility, type MongoAbility } from '@casl/ability';
import { Permit, type ActionResourceSchema } from 'permit-fe-sdk';
import { defineStore } from 'pinia';
import { useToast } from 'primevue/usetoast';
import { shallowRef, triggerRef } from 'vue';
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

/** The server endpoint that answers the UI Permissions SDK's bulk request (server/abilities.ts). */
const backendUrl = '/api/abilities';

/**
 * What the current user may do, asked in one request. `permit.check(action, resource, {})` reads a
 * stored answer without calling the server; `current` holds the same answers as a CASL ability.
 */
export const useAbilitiesStore = defineStore('abilities', () => {
  const user = useUserStore();
  const toast = useToast();
  const permit = shallowRef(Permit({ loggedInUser: user.current, backendUrl }));
  const current = shallowRef<MongoAbility>(createMongoAbility());
  let latest = permit.value;

  /**
   * Loads the answers into a new client. After a user switch that client denies every check until
   * its answers arrive. For the same user the old answers stay until then, so a refresh never
   * closes a form that somebody is filling in.
   */
  const refresh = async () => {
    const loaded = Permit({ loggedInUser: user.current, backendUrl });
    latest = loaded;
    if (permit.value.loggedInUser !== loaded.loggedInUser) {
      permit.value = loaded;
      current.value = createMongoAbility();
    }
    try {
      await loaded.loadLocalStateBulk([...UI_CHECKS]);
    } catch (error) {
      if (latest !== loaded) return false;
      const detail = error instanceof Error ? error.message : String(error);
      toast.add({ severity: 'error', summary: 'Could not load permissions', detail, life: 12000 });
    }
    if (latest !== loaded || loaded.loggedInUser !== user.current) return false;
    permit.value = loaded;
    triggerRef(permit);
    current.value = createMongoAbility(loaded.getCaslJson());
    return true;
  };

  return { current, permit, refresh };
});
