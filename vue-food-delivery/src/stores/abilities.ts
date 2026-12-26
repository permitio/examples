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
 * What the current user may do, asked once per user. `permit.check(action, resource, {})` reads a
 * stored answer without calling the server; `current` holds the same answers as a CASL ability.
 */
export const useAbilitiesStore = defineStore('abilities', () => {
  const user = useUserStore();
  const toast = useToast();
  const permit = shallowRef(Permit({ loggedInUser: user.current, backendUrl }));
  const current = shallowRef<MongoAbility>(createMongoAbility());

  /** A fresh client denies checks until this user's request finishes. */
  const refresh = async () => {
    const loaded = Permit({ loggedInUser: user.current, backendUrl });
    permit.value = loaded;
    current.value = createMongoAbility();
    try {
      await loaded.loadLocalStateBulk([...UI_CHECKS]);
    } catch (error) {
      if (permit.value !== loaded) return false;
      const detail = error instanceof Error ? error.message : String(error);
      toast.add({ severity: 'error', summary: 'Could not load permissions', detail, life: 12000 });
    }
    if (permit.value !== loaded || loaded.loggedInUser !== user.current) return false;
    triggerRef(permit);
    current.value = createMongoAbility(loaded.getCaslJson());
    return true;
  };

  return { current, permit, refresh };
});
