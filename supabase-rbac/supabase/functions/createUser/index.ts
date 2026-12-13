// Adds the signed-in user to Permit, with the Employee role if they have no role yet. The app
// calls it after sign-up.
import { serve } from '../_shared/deps.ts';
import { createUser } from '../_shared/handlers.ts';

serve('createUser', (_body, deps) => createUser(deps));
