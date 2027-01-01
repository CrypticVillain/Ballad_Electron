/**
 * project.ts — which of a vault's records are a project's (docs/writing-sync.md, phase 0): a writing world, a film or
 * a campaign, with everything in it. Most records say their world; parts and scenes say their book, a scene's
 * handwriting its scene, a player's copy of something shared its share. Every collection is listed here, so a new one
 * has to be given a place (project.test.ts fails until it is).
 *
 * What's the account's (your spells and items, your pictures and music library, the words counted each day) is a project
 * of its own, ACCOUNT, which syncs beside the others. Neither's: what
 * stays on one computer (the board's undo log), the table's passing pings, and your own characters and journals, which
 * the account already syncs (table/cloud/own.ts `owned`): a record has one owner.
 */
import { owned } from '../table/cloud/own';
import { renamed } from '../table/referee';
import type { VaultFile } from '../table/transport';

export type Rec = Record<string, unknown> & { id: string; updatedAt?: string; deletedAt?: string | null };

/** The project that isn't a world: what belongs to the account and not to any one project. */
export const ACCOUNT = 'account';

/** Whose each collection's records are: a project's, the account's, or this computer's alone. */
export const PLACE: Record<string, 'project' | 'account' | 'computer'> = {
  worlds: 'project', books: 'project', parts: 'project', scenes: 'project', entries: 'project', relationships: 'project', storylines: 'project', events: 'project', shots: 'project', shootDays: 'project', budget: 'project',
  pcs: 'project', monsters: 'project', encounters: 'project', maps: 'project', shares: 'project', copies: 'project', writingMaps: 'project', arcs: 'project', research: 'project', revisions: 'project', comments: 'project',
  scriptSnapshots: 'project', breakdown: 'project', gear: 'project', releases: 'project', vfx: 'project', cues: 'project', cuts: 'project', playScenes: 'project', tokens: 'project', inks: 'project', marks: 'project',
  handouts: 'project', tableLog: 'project', templates: 'project', randomTables: 'project', macros: 'project', boards: 'project',
  days: 'account', spells: 'account', items: 'account', pictures: 'account', music: 'account',
  gameLog: 'computer', libraryLayouts: 'computer',
};

/** What a record sits in, by its own fields: gone, the record can't be reached (or isn't of any project). */
const PARENTS: Record<string, [field: string, collection: string][]> = {
  books: [['worldId', 'worlds']],
  parts: [['bookId', 'books']],
  scenes: [['bookId', 'books'], ['partId', 'parts']],
  arcs: [['bookId', 'books']],
  scriptSnapshots: [['bookId', 'books']],
  revisions: [['sceneId', 'scenes']],
  comments: [['sceneId', 'scenes']],
  shots: [['sceneId', 'scenes']],
  inks: [['pageId', 'scenes'], ['researchId', 'research'], ['entryId', 'entries']],
  tokens: [['sceneId', 'playScenes']],
  templates: [['sceneId', 'playScenes']],
  marks: [['sceneId', 'playScenes']],
  handouts: [['sceneId', 'playScenes']],
  copies: [['shareId', 'shares']],
};

/** What holds the writing: one that's here and not in the Trash must never be left without what it sits in. */
export const WRITING = new Set(['books', 'parts', 'scenes']);

export const keyOf = (collection: string, id: string) => `${collection}/${id}`;
export function splitKey(key: string): [collection: string, id: string] {
  const slash = key.indexOf('/');
  return [key.slice(0, slash), key.slice(slash + 1)];
}

export const recordIn = (vault: VaultFile, collection: string, id: string): Rec | null => {
  const r = (vault[collection] as Record<string, Rec> | undefined)?.[id];
  return r && typeof r === 'object' ? r : null;
};

/** The keys of what a record sits in, its world included. */
export function parentsOf(collection: string, r: Rec): string[] {
  const out: string[] = [];
  for (const [field, parent] of PARENTS[collection] ?? []) if (typeof r[field] === 'string' && r[field]) out.push(keyOf(parent, r[field]));
  if (collection !== 'worlds' && collection !== 'books' && typeof r.worldId === 'string' && r.worldId) out.push(keyOf('worlds', r.worldId));
  return out;
}

/**
 * The project a record is in: its own world, or that of what it sits in. Null where it can't be told (it's in no
 * project, or what it sits in isn't here): which is never taken for "moved out of it".
 */
export function homeOf(vault: VaultFile, collection: string, r: Rec, depth = 0): string | null {
  if (PLACE[collection] === 'account') return ACCOUNT;
  if (PLACE[collection] !== 'project' || depth > 5) return null;
  if (collection === 'worlds') return r.id;
  if (collection === 'tableLog' && r.kind === 'ping') return null;
  if (typeof r.worldId === 'string' && r.worldId) return r.worldId;
  for (const [field, parent] of PARENTS[collection] ?? []) {
    const up = typeof r[field] === 'string' ? recordIn(vault, parent, r[field]) : null;
    const home = up && homeOf(vault, parent, up, depth + 1);
    if (home) return home;
  }
  return null;
}

/** A project's records, by `<collection>/<id>`. None for sample content: every computer has its own. */
export function projectRecords(vault: VaultFile, project: string): Map<string, Rec> {
  const out = new Map<string, Rec>();
  if (project === ACCOUNT) {
    for (const collection of Object.keys(PLACE)) if (PLACE[collection] === 'account') for (const r of Object.values((vault[collection] ?? {}) as Record<string, Rec>)) if (r && typeof r === 'object' && typeof r.id === 'string' && !r.sample) out.set(keyOf(collection, r.id), r);
    return out;
  }
  const world = recordIn(vault, 'worlds', project);
  if (world?.sample) return out;
  const mine = owned(vault);
  for (const collection of Object.keys(PLACE)) {
    if (PLACE[collection] !== 'project') continue;
    for (const r of Object.values((vault[collection] ?? {}) as Record<string, Rec>)) {
      if (!r || typeof r !== 'object' || typeof r.id !== 'string' || homeOf(vault, collection, r) !== project) continue;
      const key = keyOf(collection, r.id);
      if (!mine.has(key)) out.set(key, r);
    }
  }
  return out;
}

/** What of a record stays on each computer: how its sidebars are arranged, and the game being run from it now. */
const OWN_FIELDS: Record<string, string[]> = { worlds: ['layouts', 'folders'], pcs: ['layouts', 'mapFolders'] };

/** A record as the project has it: without what stays on this computer, its local account the Monospace one. */
export function outward(collection: string, r: Rec, local: string, me: string): Rec {
  const own = OWN_FIELDS[collection];
  let out = own ? (Object.fromEntries(Object.entries(r).filter(([k]) => !own.includes(k))) as Rec) : r;
  if (collection === 'worlds' && (out.tabletop as { live?: unknown } | undefined)?.live !== undefined) {
    const { live: _live, ...tabletop } = out.tabletop as Record<string, unknown>;
    out = { ...out, tabletop };
  }
  return renamed(out, local, me);
}

/** …and as this computer has it: with what stays here kept from the record it replaces. */
export function inward(collection: string, r: Rec, now: Rec | null, local: string, me: string): Rec {
  let out = renamed(r, me, local);
  for (const k of OWN_FIELDS[collection] ?? []) if (now?.[k] !== undefined) out = { ...out, [k]: now[k] };
  const live = collection === 'worlds' ? (now?.tabletop as { live?: unknown } | undefined)?.live : undefined;
  return live === undefined ? out : { ...out, tabletop: { ...(out.tabletop as object | undefined), live } };
}
