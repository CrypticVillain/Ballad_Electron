/**
 * journal.ts — what sync replaced or deleted here, written down before it did (docs/writing-sync.md, rule 4): one
 * file a sync that changed something, beside the vault, kept 30 days. Undo Last Sync puts back from it, and it says
 * what a sync changed. What lost when something changed in two places is in it too, whichever side that was.
 * No Electron in it: whoever runs the sync says which folder.
 */
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canon } from '../../shared/canon';
import { stampAfter, type SyncChange } from '../../shared/sync/take';
import { replaceFile } from '../files';
import type { VaultFile } from '../table/transport';
import { keyOf, recordIn } from './project';

/** What changed of a record: what was here (null: nothing), and a fingerprint of what came (null: deleted). */
export type Changed = { collection: string; id: string; before: unknown; after: string | null };
/** What lost when a record changed in two places: this computer's, or the cloud's. */
export type LostSide = { collection: string; id: string; side: 'here' | 'cloud'; record: unknown };
/** A record both computers changed, brought together. `clash`: some of it was changed on both, and one side's lost (shared/sync/take). */
export type MergedHere = { collection: string; id: string; clash: 'revision' | 'copy' | 'undo' | null };
export type JournalEntry = { id: string; at: string; project: string; changes: Changed[]; lost: LostSide[]; merged?: MergedHere[]; undone?: string; undoes?: string };
export type JournalLine = { id: string; at: string; project: string; replaced: number; deleted: number; added: number; lost: number; undone: boolean; undo: boolean };

export const JOURNAL_KEPT = 30 * 86_400_000;
export const printOf = (v: unknown): string => createHash('sha256').update(canon(v)).digest('base64url');

const NAME = /^[\w-]+\.json$/;

export class SyncJournal {
  constructor(
    private readonly dir: string,
    private readonly now: () => number = Date.now,
  ) {}

  private file = (id: string) => path.join(this.dir, `${id}.json`);

  /** Writes an entry, whole or not at all, and says its id once it's on the disk. */
  async write(entry: Omit<JournalEntry, 'id' | 'at'>): Promise<JournalEntry> {
    const t = this.now();
    // (Its id sorts by time.)
    const whole: JournalEntry = { ...entry, id: `${String(t).padStart(15, '0')}-${randomUUID().slice(0, 8)}`, at: new Date(t).toISOString() };
    await this.put(whole);
    return whole;
  }

  /** An entry as it turned out (some of it wasn't taken), or none if nothing was. */
  async correct(entry: JournalEntry): Promise<void> {
    if (entry.changes.length || entry.lost.length || entry.merged?.length) await this.put(entry);
    else await fs.promises.rm(this.file(entry.id), { force: true });
  }

  private async put(entry: JournalEntry) {
    await fs.promises.mkdir(this.dir, { recursive: true });
    const temp = `${this.file(entry.id)}.tmp`;
    await fs.promises.writeFile(temp, JSON.stringify(entry), 'utf8');
    await replaceFile(temp, this.file(entry.id));
  }

  private async ids(): Promise<string[]> {
    const names = await fs.promises.readdir(this.dir).catch(() => [] as string[]);
    return names.filter((n) => NAME.test(n)).map((n) => n.slice(0, -5)).sort();
  }

  async read(id: string): Promise<JournalEntry | null> {
    if (!NAME.test(`${id}.json`)) return null;
    try {
      return JSON.parse(await fs.promises.readFile(this.file(id), 'utf8')) as JournalEntry;
    } catch {
      return null;
    }
  }

  /** What's in it, newest first. */
  async list(): Promise<JournalLine[]> {
    const out: JournalLine[] = [];
    for (const id of (await this.ids()).reverse()) {
      const e = await this.read(id);
      if (!e) continue;
      const n = (f: (c: Changed) => boolean) => e.changes.filter(f).length;
      out.push({ id, at: e.at, project: e.project, replaced: n((c) => c.before !== null && c.after !== null), deleted: n((c) => c.after === null), added: n((c) => c.before === null), lost: e.lost.length, undone: Boolean(e.undone), undo: Boolean(e.undoes) });
    }
    return out;
  }

  /** The last sync that replaced or deleted something and hasn't been undone. */
  async lastToUndo(project: string): Promise<JournalEntry | null> {
    for (const id of (await this.ids()).reverse()) {
      const e = await this.read(id);
      if (e && e.project === project && !e.undone && !e.undoes && e.changes.some((c) => c.before !== null)) return e;
    }
    return null;
  }

  /** What was brought together lately, newest first, each record once. */
  async merges(project: string, most = 5): Promise<(MergedHere & { at: string })[]> {
    const out = new Map<string, MergedHere & { at: string }>();
    for (const id of (await this.ids()).reverse()) {
      const e = await this.read(id);
      if (e?.project === project) for (const m of e.merged ?? []) if (!out.has(keyOf(m.collection, m.id))) out.set(keyOf(m.collection, m.id), { ...m, at: e.at });
      if (out.size >= most) break;
    }
    return [...out.values()].slice(0, most);
  }

  async markUndone(id: string): Promise<void> {
    const e = await this.read(id);
    if (e) await this.put({ ...e, undone: new Date(this.now()).toISOString() });
  }

  /** What's older than 30 days goes. */
  async prune(): Promise<void> {
    for (const id of await this.ids()) if (this.now() - Number(id.slice(0, 15)) > JOURNAL_KEPT) await fs.promises.rm(this.file(id), { force: true });
  }
}

/**
 * What undoing an entry changes: what it replaced or deleted is put back, as a change made now (so it goes to the
 * other computers like any other). What's been changed since is left alone and counted (`since`): undoing a sync never
 * takes back your own writing. What the sync only added stays.
 */
export function undoChanges(entry: JournalEntry, vault: VaultFile, now: string): { changes: SyncChange[]; since: string[] } {
  const changes: SyncChange[] = [];
  const since: string[] = [];
  for (const c of entry.changes) {
    if (c.before === null) continue;
    const here = recordIn(vault, c.collection, c.id);
    if ((here ? printOf(here) : null) !== c.after) {
      since.push(keyOf(c.collection, c.id));
      continue;
    }
    const before = c.before as Record<string, unknown>;
    const later = stampAfter(here, stampAfter(before, now));
    changes.push({ collection: c.collection, id: c.id, before: here, record: { ...before, updatedAt: later } });
  }
  return { changes, since };
}
