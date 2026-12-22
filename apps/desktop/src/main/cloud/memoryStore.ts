/**
 * memoryStore.ts — where a sign-in that's still under way keeps what it
 * needs (its session is moved to the keychain's file once it's done): in
 * memory only.
 *
 * The account service's library throws the sign-in's own secret away when a
 * code it's given turns out wrong. Anything on this computer can send a code
 * to the page the app serves while you sign in (callback.ts), so a wrong one
 * mustn't cost the sign-in: what was kept is put back, and the real code,
 * when it comes, still works.
 *
 * Copied from Libretto (Libretto_Electron, src/main/cloud/memoryStore.ts, December 2026), with its test.
 */
type Storage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void>; removeItem(key: string): Promise<void> };
export type MemoryStore = Storage & { /** What's kept now, to put back later. */ copy(): Map<string, string>; restore(kept: ReadonlyMap<string, string>): void };

export function inMemory(): MemoryStore {
  const items = new Map<string, string>();
  return {
    getItem: async (k) => items.get(k) ?? null,
    setItem: async (k, v) => void items.set(k, v),
    removeItem: async (k) => void items.delete(k),
    copy: () => new Map(items),
    restore: (kept) => {
      items.clear();
      for (const [k, v] of kept) items.set(k, v);
    },
  };
}

/** Tries a code. `failed` says whether an answer is a failure: then (or if it throws) the store is as it was before. */
export async function tryCode<T>(store: MemoryStore, exchange: () => Promise<T>, failed: (answer: T) => boolean): Promise<T> {
  const kept = store.copy();
  try {
    const answer = await exchange();
    if (failed(answer)) store.restore(kept);
    return answer;
  } catch (error) {
    store.restore(kept);
    throw error;
  }
}
