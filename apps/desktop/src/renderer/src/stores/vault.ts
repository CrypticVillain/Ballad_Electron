import { create } from 'zustand';
import { useOpenEditors } from '@/components/editor/open';
import { changedHere, typingIn } from './typing';
import { migrate } from '@/lib/migrate';
import { COLLECTIONS, emptyVault, now, VAULT_VERSION, type Collection, type RecordOf, type Vault } from '@/lib/model';
import { canon } from '../../../shared/canon';
import { DELETED_KEPT, stampAfter, type Deleted, type SyncChange, type SyncMark, type SyncTaken } from '../../../shared/sync/take';

/**
 * Vault store — all of the user's data, held in memory and written to the
 * local vault file (main/vault.ts) a moment after each change.
 *
 *   load()                 reads the file at startup (true = first run: main.tsx then seeds starter content);
 *                          an older vault is brought up to date (lib/migrate.ts) and written back
 *   put / patch / remove   the only ways to change data; everything in lib/actions.ts uses them
 *   flush()                writes a pending save now (before switching accounts)
 *   applyRemote(changes)   takes records changed elsewhere (another window) without sending them back
 *   takeSync(changes)      takes what a project's sync settled (main/sync), each only if nothing changed here meanwhile
 *
 * A vault a newer Ballad saved isn't opened, and never written over (`newer`: app.tsx says so). Delete Forever is
 * remembered in the vault (`deleted`), and a change is always stamped later than what it changes (stampAfter), both
 * for sync.
 *
 * Every change is also a record-by-record message (Change): the main window
 * relays its own to an open Play window (main/table.ts, the stand-in for a
 * server), and takes the Play window's in. A Play window (setRemote) saves
 * nothing itself: its changes go to the campaign's owner, through the main
 * process. Records carry updatedAt / deletedAt, so a real server can diff them.
 */

/** A record changed (or, null, purged): what windows send each other. */
export type Change = { collection: Collection; id: string; record: unknown };

/** Where a Play window sends its changes in place of saving (null: this window saves its own vault). */
let remote: ((changes: Change[]) => void) | null = null;
export const setRemote = (sink: ((changes: Change[]) => void) | null) => {
  remote = sink;
};

/** A change made in this window: the record before and after (null: there was none, or it's gone). */
export type Observed = { collection: Collection; id: string; before: unknown; after: unknown };

/** Who's told of each change made here (Play's window: its game log, play/table/history). */
let observer: ((change: Observed) => void) | null = null;
export const observeChanges = (fn: ((change: Observed) => void) | null) => {
  observer = fn;
};

/** After a change: saved here and relayed to a Play window, or (a Play window) sent to the owner. */
function changed(collection: Collection, id: string, before: unknown) {
  changedHere(`${collection}/${id}`);
  const change: Change = { collection, id, record: useVault.getState().vault[collection][id] ?? null };
  observer?.({ collection, id, before: before ?? null, after: change.record });
  if (remote) return remote([change]);
  scheduleSave();
  window.api?.table?.relay([change]);
}

const isCollection = (c: string): c is Collection => (COLLECTIONS as string[]).includes(c);

/** What Delete Forever isn't remembered for: the table's passing things, which come and go by themselves. */
const PASSING = new Set<Collection>(['tableLog', 'gameLog', 'templates']);

/** The vault's deleted-for-good list, with this record on it (not sample content: every computer has its own), or off it again (it's back). */
function withDeleted(deleted: Deleted, collection: Collection, id: string, record: { sample?: boolean } | null): Deleted {
  const key = `${collection}/${id}`;
  if (record) return PASSING.has(collection) || record.sample ? deleted : { ...deleted, [key]: now() };
  if (!(key in deleted)) return deleted;
  const { [key]: _back, ...rest } = deleted;
  return rest;
}

type SaveState = 'saved' | 'saving' | 'error';

type VaultState = {
  status: 'loading' | 'ready';
  /** The vault file is a newer Ballad's, of this version: not opened, and nothing's saved over it. */
  newer: number | null;
  saveState: SaveState;
  vault: Vault;
  load: () => Promise<{ fresh: boolean; newer?: boolean }>;
  put: <C extends Collection>(collection: C, record: RecordOf<C>) => void;
  patch: <C extends Collection>(collection: C, id: string, changes: Partial<RecordOf<C>>) => void;
  /** Soft delete: sets deletedAt (lists hide it; the Trash shows it). */
  remove: (collection: Collection, id: string) => void;
  /** Undoes remove(): clears deletedAt. */
  restore: (collection: Collection, id: string) => void;
  /** Hard delete: the record leaves the vault (Trash → Delete Forever / Empty Trash). */
  purge: (collection: Collection, id: string) => void;
  /** Replaces the whole vault (import, reset). */
  replace: (vault: Vault) => void;
  /** Records changed in another window: taken in (and saved, unless this is a Play window), not sent back. */
  applyRemote: (changes: Change[]) => void;
  /**
   * What a project's sync settled: each change is taken only if what's here is still what the sync saw, and, for a
   * scene, nobody's typing in it. Says which were, once they're on the disk, with how far the sync had come (`mark`).
   */
  takeSync: (changes: SyncChange[], mark?: SyncMark) => Promise<SyncTaken>;
  flush: () => Promise<void>;
};

export const useVault = create<VaultState>((set, get) => ({
  status: 'loading',
  newer: null,
  saveState: 'saved',
  vault: emptyVault(),

  load: async () => {
    let vault: Vault | null = null;
    let upgraded = false;
    try {
      const text = await window.api.vault.load();
      if (text) {
        const saved = JSON.parse(text) as Partial<Vault>;
        if ((saved.version ?? 1) > VAULT_VERSION) {
          set({ newer: saved.version!, status: 'ready' });
          return { fresh: false, newer: true };
        }
        vault = migrate(saved);
        upgraded = (saved.version ?? 1) < vault.version;
        const since = new Date(Date.now() - DELETED_KEPT).toISOString();
        if (Object.values(vault.deleted).some((at) => at < since)) vault.deleted = Object.fromEntries(Object.entries(vault.deleted).filter(([, at]) => at >= since));
      }
    } catch (error) {
      console.error('Could not read the vault; starting a new one.', error);
    }
    set({ vault: vault ?? emptyVault(), status: 'ready' });
    // An older vault, brought up to date: written back now, so the file is in the new shape.
    if (upgraded) scheduleSave();
    return { fresh: !vault };
  },

  put: (collection, record) => {
    const before = get().vault[collection][record.id];
    const next = before && before !== record ? { ...record, updatedAt: stampAfter(before, record.updatedAt) } : record;
    set((s) => ({ vault: { ...s.vault, [collection]: { ...s.vault[collection], [record.id]: next }, deleted: withDeleted(s.vault.deleted, collection, record.id, null) } }));
    changed(collection, record.id, before);
  },

  patch: (collection, id, changes) => {
    const current = get().vault[collection][id];
    if (!current) return;
    const next = { ...current, ...changes, updatedAt: stampAfter(current) };
    set((s) => ({ vault: { ...s.vault, [collection]: { ...s.vault[collection], [id]: next } } }));
    changed(collection, id, current);
  },

  remove: (collection, id) => {
    const current = get().vault[collection][id];
    if (!current) return;
    const stamp = stampAfter(current);
    set((s) => ({
      vault: { ...s.vault, [collection]: { ...s.vault[collection], [id]: { ...current, deletedAt: stamp, updatedAt: stamp } } },
    }));
    changed(collection, id, current);
  },

  restore: (collection, id) => {
    const current = get().vault[collection][id];
    if (!current?.deletedAt) return;
    set((s) => ({
      vault: { ...s.vault, [collection]: { ...s.vault[collection], [id]: { ...current, deletedAt: null, updatedAt: stampAfter(current) } } },
    }));
    changed(collection, id, current);
  },

  purge: (collection, id) => {
    const current = get().vault[collection][id];
    if (!current) return;
    set((s) => {
      const { [id]: _gone, ...rest } = s.vault[collection];
      return { vault: { ...s.vault, [collection]: rest, deleted: withDeleted(s.vault.deleted, collection, id, current) } };
    });
    changed(collection, id, current);
  },

  replace: (vault) => {
    set({ vault: migrate(vault) });
    if (!remote) scheduleSave();
  },

  applyRemote: (changes) => {
    set((s) => {
      const vault = { ...s.vault };
      for (const { collection, id, record } of changes) {
        if (!isCollection(collection)) continue;
        const map = { ...(vault[collection] as Record<string, unknown>) };
        if (record || map[id]) vault.deleted = withDeleted(vault.deleted, collection, id, record ? null : (map[id] as { sample?: boolean }));
        if (record) map[id] = record;
        else delete map[id];
        (vault as Record<string, unknown>)[collection] = map;
      }
      return { vault };
    });
    if (!remote) scheduleSave();
  },

  takeSync: async (changes, mark) => {
    const taken = new Set<string>();
    if (remote || get().newer) return { taken: [] };
    const editors = useOpenEditors.getState().editors;
    const took: Change[] = [];
    set((s) => {
      const vault = mark ? { ...s.vault, synced: { ...s.vault.synced, [mark.project]: mark.mark } } : { ...s.vault };
      for (const { collection, id, before, record, needs } of changes) {
        const key = `${collection}/${id}`;
        if (!isCollection(collection) || (needs && !taken.has(needs))) continue;
        if (typingIn(key) || (collection === 'scenes' && editors[id]?.typing())) continue;
        const records = vault[collection as Collection] as Record<string, unknown>;
        if (canon(records[id] ?? null) !== canon(before)) continue;
        const map = { ...records };
        if (record) map[id] = record;
        else delete map[id];
        (vault as Record<string, unknown>)[collection] = map;
        if (record) vault.deleted = withDeleted(vault.deleted, collection as Collection, id, null);
        taken.add(key);
        took.push({ collection: collection as Collection, id, record });
      }
      return took.length || mark ? { vault } : s;
    });
    if (!took.length && !mark) return { taken: [] };
    // (An editor reads its scene once, as it opens: one on the screen is given the new text.)
    for (const c of took) if (c.collection === 'scenes' && c.record) editors[c.id]?.reload((c.record as Vault['scenes'][string]).content);
    if (took.length) window.api?.table?.relay(took);
    scheduleSave();
    await get().flush();
    return { taken: [...taken] };
  },

  flush: async () => {
    if (!timer) return void (await writing);
    clearTimeout(timer);
    timer = null;
    writing = window.api.vault.save(JSON.stringify(get().vault));
    await writing;
    set({ saveState: 'saved' });
  },
}));

// ── Saving ────────────────────────────────────────────────────────────────
// Debounced: a burst of edits (typing in a page) becomes one write. If the
// window closes with a save pending, it's written synchronously on the way out.

const SAVE_DELAY = 400;
let timer: ReturnType<typeof setTimeout> | null = null;
/** The save being written (flush waits for it: a Play window opened right after reads the file). */
let writing: Promise<unknown> = Promise.resolve();

/** Nothing waiting to be written, and nothing being written (lib/idle.ts: what the end-to-end tests wait for). */
export function vaultIdle(): boolean {
  return !timer && useVault.getState().saveState !== 'saving';
}

function scheduleSave() {
  // (A newer Ballad's vault: this one would write over what it can't read.)
  if (useVault.getState().newer) return;
  if (timer) clearTimeout(timer);
  useVault.setState({ saveState: 'saving' });
  timer = setTimeout(() => {
    timer = null;
    writing = window.api.vault
      .save(JSON.stringify(useVault.getState().vault))
      .then(() => {
        if (!timer) useVault.setState({ saveState: 'saved' });
      })
      .catch((error: unknown) => {
        console.error('Saving the vault failed', error);
        useVault.setState({ saveState: 'error' });
      });
  }, SAVE_DELAY);
}

window.addEventListener('beforeunload', () => {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  window.api.vault.saveSync(JSON.stringify(useVault.getState().vault));
});
