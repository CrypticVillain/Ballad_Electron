import { create } from 'zustand';
import { toast } from 'sonner';
import { WHERE, type ProjectHere, type SyncHere } from '../../../shared/sync/status';
import type { SyncChange } from '../../../shared/sync/take';
import type { OnlineAnswer } from '../../../shared/ipc';

/** How your synced projects stand, as the main process says (main/sync/projects.ts). */
export const useSync = create<SyncHere>(() => ({ available: false, why: null, all: false, projects: [] }));

const look = () => window.api.sync.get().then((now) => useSync.setState(now, true));

/** Asks how it stands, and keeps the store in step from then on. */
export function followSync(): void {
  void look();
  window.api.table.online.onChanged(() => void look());
}

export const useProjectSync = (id: string | null | undefined): ProjectHere | undefined => useSync((s) => (id ? s.projects.find((p) => p.id === id) : undefined));

const nameOf = (c: SyncChange) => {
  const r = c.record as { name?: string; title?: string } | null;
  return r?.title || r?.name || 'Something untitled';
};

/** What both computers changed in the same place, as a sync brings it together: where to find the one that isn't there. (What came together whole is only listed in the project's Sync.) */
export function sayClashes(changes: SyncChange[]): void {
  const met = changes.filter((c) => c.clash);
  const [one] = met;
  if (!one) return;
  if (met.length > 1) return void toast(`${met.length} things were changed in the same place on two computers`, { description: 'The newer change was kept in each. The world menu’s Sync… says which, and where the other is.', duration: 15_000 });
  toast(`“${nameOf(one)}” was changed in the same place on two computers`, { description: `The newer change was kept. ${WHERE[one.clash!]}`, duration: 15_000 });
}

/** Something you turned: what it answers is how things stand now; what went wrong is said. Whether it worked. */
export async function turnSync(work: Promise<OnlineAnswer<SyncHere>>): Promise<boolean> {
  const answer = await work;
  if (answer.ok) useSync.setState(answer.value, true);
  else toast.error('That didn’t work', { description: answer.message });
  return answer.ok;
}
