// Creates, updates or deletes a to-do when the PDP allows the signed-in user that action.
import { serve } from '../_shared/deps.ts';
import { todos } from '../_shared/handlers.ts';

serve('todos', todos);
