// Adds a new poll to Permit and makes the signed-in user, its creator, the `creator` of it.
import { serve } from '../_shared/deps.ts';
import { updateCreatorRole } from '../_shared/handlers.ts';

serve('updateCreatorRole', updateCreatorRole);
