import { Assistant } from '@/components/assistant';
import { api, currentPersona } from '@/lib/api';
import type { Persona } from '@/lib/types';

export default async function AssistantPage() {
  const persona = await currentPersona();
  const personas = await api<Persona[]>('/api/personas');
  const name = personas.find((p) => p.key === persona)?.name ?? persona;
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl">Assistant</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Answers only from the records you may see, at your access level.
        </p>
      </div>
      <Assistant key={persona} askingAs={name} />
    </div>
  );
}
