/**
 * bench.ts — make-believe computers with one project between them, for the sync tests: each has a window (its vault
 * in memory), a disk (the vault file, the sync's state, the journal) and a clock of its own, which may be wrong. A
 * crash loses the window and keeps the disk. The window takes what a sync settled by the same rules as the real one
 * (renderer/src/stores/vault.ts takeSync), which vault.sync.test.ts checks there.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { canon } from '../../shared/canon';
import type { SpaceKeys } from '../../shared/cloud/seal';
import { stampAfter, type Deleted, type SyncChange, type SyncMark } from '../../shared/sync/take';
import { VAULT_VERSION } from '../../shared/vaultVersion';
import type { VaultFile } from '../table/transport';
import { freshSync, ProjectSync, type SyncState } from './engine';
import { FakeProjectServer } from './fakeServer';
import { SyncJournal } from './journal';
import { keyOf, recordIn, type Rec } from './project';
import type { ProjectServer } from './server';

export const ME = '11111111-1111-4111-8111-111111111111';
export const newKeys = (): SpaceKeys => new Map([[1, new Uint8Array(randomBytes(32))]]);
export const copyOf = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
export class Crash extends Error {}

const folders: string[] = [];
process.on('exit', () => folders.forEach((f) => rmSync(f, { recursive: true, force: true })));

/** Time passes the same for everybody; each computer's clock may be off by some. */
export class Time {
  t = Date.parse('2026-12-20T10:00:00.000Z');
  pass(ms = 1000) {
    this.t += ms;
  }
}

export class Computer {
  window: VaultFile;
  disk: { vault: string; state: string };
  readonly folder = mkdtempSync(path.join(tmpdir(), 'ballad-sync-'));
  journal: SyncJournal;
  sync: ProjectSync;
  /** Called at each step of a sync, by name: throw a Crash to stop the computer there. */
  step: (at: string) => void = () => {};
  /** Scenes somebody's typing in. */
  typing = new Set<string>();
  copies: string[] = [];

  constructor(
    readonly name: string,
    readonly server: ProjectServer,
    readonly project: string,
    readonly keys: SpaceKeys,
    readonly time: Time,
    vault: VaultFile = { version: VAULT_VERSION },
    readonly off = 0,
  ) {
    folders.push(this.folder);
    this.window = copyOf(vault);
    this.disk = { vault: JSON.stringify(vault), state: JSON.stringify(freshSync()) };
    this.journal = new SyncJournal(this.folder, () => this.time.t + this.off);
    this.sync = this.engine();
  }

  get local() {
    return `local-${this.name}`;
  }
  now = () => new Date(this.time.t + this.off).toISOString();

  private engine(): ProjectSync {
    return new ProjectSync(
      {
        server: this.server,
        project: this.project,
        keys: this.keys,
        device: this.name,
        local: this.local,
        me: ME,
        now: () => this.time.t + this.off,
        journal: this.journal,
        vault: async () => {
          this.step('read');
          this.save();
          return JSON.parse(this.disk.vault) as VaultFile;
        },
        take: async (changes, mark) => {
          this.step('journaled');
          const taken = this.takeSync(changes, mark);
          this.step('in the window');
          this.save();
          this.step('on the disk');
          return { taken };
        },
        safetyCopy: async () => void this.copies.push(this.disk.vault),
        keep: async (state) => {
          this.step('keep');
          this.disk.state = JSON.stringify(state);
          this.step('kept');
        },
      },
      JSON.parse(this.disk.state) as SyncState,
    );
  }

  /** The window's pending save, written. */
  save() {
    this.disk.vault = JSON.stringify(this.window);
  }

  /** It went down: started again on what was on the disk. */
  restart() {
    this.window = JSON.parse(this.disk.vault) as VaultFile;
    this.typing.clear();
    this.sync = this.engine();
  }

  /** As stores/vault.ts takeSync. */
  private takeSync(changes: SyncChange[], mark?: SyncMark): string[] {
    if (mark) ((this.window.synced ??= {}) as Record<string, string>)[mark.project] = mark.mark;
    const taken: string[] = [];
    for (const { collection, id, before, record, needs } of changes) {
      if (needs && !taken.includes(needs)) continue;
      if (collection === 'scenes' && this.typing.has(id)) continue;
      const records = ((this.window[collection] ??= {}) as Record<string, unknown>);
      if (canon(records[id] ?? null) !== canon(before)) continue;
      if (record) records[id] = copyOf(record);
      else delete records[id];
      if (record) delete ((this.window.deleted ?? {}) as Deleted)[keyOf(collection, id)];
      taken.push(keyOf(collection, id));
    }
    return taken;
  }

  // What somebody does in the window, as stores/vault.ts does it.

  get(collection: string, id: string): Rec | null {
    return recordIn(this.window, collection, id);
  }
  all(collection: string): Rec[] {
    return Object.values((this.window[collection] ?? {}) as Record<string, Rec>);
  }
  put(collection: string, record: Record<string, unknown> & { id: string }) {
    const at = this.now();
    const before = this.get(collection, record.id);
    ((this.window[collection] ??= {}) as Record<string, unknown>)[record.id] = { createdAt: at, deletedAt: null, ...record, updatedAt: stampAfter(before, at) };
    delete ((this.window.deleted ??= {}) as Deleted)[keyOf(collection, record.id)];
  }
  patch(collection: string, id: string, changes: Record<string, unknown>) {
    const before = this.get(collection, id);
    if (before) (this.window[collection] as Record<string, unknown>)[id] = { ...before, ...changes, updatedAt: stampAfter(before, this.now()) };
  }
  trash(collection: string, id: string) {
    this.patch(collection, id, { deletedAt: this.now() });
  }
  purge(collection: string, id: string) {
    if (!this.get(collection, id)) return;
    delete (this.window[collection] as Record<string, unknown>)[id];
    ((this.window.deleted ??= {}) as Deleted)[keyOf(collection, id)] = this.now();
  }
  write(id: string, words: string) {
    this.patch('scenes', id, sceneText(words));
  }
}

export const sceneText = (text: string) => ({ text, content: text.split('\n').map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t, styles: {} }], children: [] })), words: text.split(/\s+/).filter(Boolean).length });

/** A small project: a world, a book in two parts, three scenes, a place, a board. */
export function smallProject(project = 'w1'): VaultFile {
  const at = '2026-12-01T09:00:00.000Z';
  const r = (id: string, more: object) => ({ id, createdAt: at, updatedAt: at, deletedAt: null, ...more });
  const scene = (id: string, partId: string, order: number, words: string) => r(id, { bookId: 'b1', partId, title: `Scene ${id}`, order, status: 'draft', ...sceneText(words) });
  return {
    version: VAULT_VERSION,
    deleted: {},
    worlds: { [project]: r(project, { section: 'writing', name: 'The Glass Archipelago', genre: 'Fantasy', era: '', summary: '', order: 0, calendar: { months: ['Frost', 'Thaw'], days: 7 } }) },
    books: { b1: r('b1', { worldId: project, title: 'The Lamp', order: 0 }) },
    parts: { p1: r('p1', { bookId: 'b1', title: 'One', order: 0 }), p2: r('p2', { bookId: 'b1', title: 'Two', order: 1 }) },
    scenes: { s1: scene('s1', 'p1', 0, 'The lamp went out.'), s2: scene('s2', 'p1', 1, 'Ines climbed.'), s3: scene('s3', 'p2', 0, 'The sea was flat.') },
    entries: { e1: r('e1', { worldId: project, kind: 'place', name: 'The Lighthouse', about: 'Old stone.' }) },
    boards: { bd1: r('bd1', { worldId: project, name: 'Plot', order: 0, cards: [{ id: 'c1', text: 'Start', x: 0, y: 0, w: 100, h: 60, color: 0 }], frames: [], lines: [] }) },
  } as unknown as VaultFile;
}

/** A laptop with the project, and a desktop with nothing yet. */
export function pair(vault = smallProject(), off: [number, number] = [0, 0]) {
  const server = new FakeProjectServer();
  const keys = newKeys();
  const time = new Time();
  const laptop = new Computer('Laptop', server, 'w1', keys, time, vault, off[0]);
  const desktop = new Computer('Desktop', server, 'w1', keys, time, undefined, off[1]);
  const both = async () => {
    for (let i = 0; i < 3; i++) for (const c of [laptop, desktop]) {
      await c.sync.run();
      time.pass(10);
    }
  };
  return { server, keys, time, laptop, desktop, both };
}
