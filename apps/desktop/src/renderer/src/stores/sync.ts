import { create } from 'zustand';
import { toast } from 'sonner';
import type { ProjectHere, SyncHere } from '../../../shared/sync/status';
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

/** Something you turned: what it answers is how things stand now; what went wrong is said. Whether it worked. */
export async function turnSync(work: Promise<OnlineAnswer<SyncHere>>): Promise<boolean> {
  const answer = await work;
  if (answer.ok) useSync.setState(answer.value, true);
  else toast.error('That didn’t work', { description: answer.message });
  return answer.ok;
}
