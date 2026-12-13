// Adds the signed-in user to Permit with the `authenticated` role. The app calls it after sign-up.
import { serve } from '../_shared/deps.ts';
import { syncUser } from '../_shared/handlers.ts';

serve('syncUser', (_body, deps) => syncUser(deps));
