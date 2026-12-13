// Asks the PDP whether the signed-in user may read, update, delete or vote on a poll.
import { serve } from '../_shared/deps.ts';
import { checkPermission } from '../_shared/handlers.ts';

serve('checkPermission', checkPermission);
