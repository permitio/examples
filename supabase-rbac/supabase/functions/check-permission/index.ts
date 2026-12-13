// Asks the PDP whether the signed-in user may create, read, update or delete to-dos.
import { serve } from '../_shared/deps.ts';
import { checkPermission } from '../_shared/handlers.ts';

serve('check-permission', checkPermission);
