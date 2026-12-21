import { migrate } from '@/lib/migrate';
import { COLLECTIONS, newId, VAULT_VERSION, type Collection, type Vault, type World, type WorldSection } from '@/lib/model';

/**
 * Settings → Data → Import A Backup (pure): reading a file made by Export
 * Everything As JSON, and what importing it does.
 *
 *   readBackup(text)        checks it (a Ballad vault, well formed, from this Ballad or an older one),
 *                           brings it up to date (migrate) and sums it up; or says plainly why not
 *   addWorlds(vault, b)     Add Its Worlds: copies of the backup's worlds (and your characters in no
 *                           campaign) beside what's here, every id new and every link pointed at the copies
 *
 * Replace Everything is the store's replace() with the backup (after a safety
 * copy: main/vault.ts). Pictures and music aren't in the file: they're files
 * beside the vault, named by the records, and a missing one just shows empty.
 */

type Loose = Record<string, unknown>;
type AnyRecord = Loose & { id: string; deletedAt?: string | null };

/** How deep a record may nest (a scene's blocks, lists in lists): deeper is no Ballad record. */
const MAX_DEPTH = 120;
const MAX_ID = 200;

export type WorldSummary = { id: string; name: string; section: WorldSection; counts: { label: string; n: number }[] };
export type BackupSummary = {
  version: number;
  worlds: WorldSummary[];
  /** Your characters in no campaign (Tabletop's Player view), and their journals. */
  characters: number;
  /** Deleted things in its Trash. */
  trashed: number;
  /** Picture and music files its records name (kept beside the vault, not in the file). */
  files: number;
};
export type ReadBackup = { ok: true; vault: Vault; summary: BackupSummary } | { ok: false; error: string };

const NOT_BALLAD = 'That isn’t a Ballad backup. Pick a file made by Settings → Data → Export Everything As JSON.';

const isObject = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Checks it, brings it up to date and sums it up; or says why it can't be imported. */
export function readBackup(text: string): ReadBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, error: 'That file isn’t JSON, so it can’t be a Ballad backup. Pick a file made by Export Everything As JSON.' };
  }
  if (!isObject(raw) || !isObject(raw.worlds) || !(['books', 'scenes', 'entries'] as const).some((c) => c in raw)) return { ok: false, error: NOT_BALLAD };
  const version = raw.version ?? 1;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return { ok: false, error: NOT_BALLAD };
  if (version > VAULT_VERSION) return { ok: false, error: `This backup was made by a newer Ballad (its vault is version ${version}; this one reads up to ${VAULT_VERSION}). Update Ballad, then import it.` };
  const shape = checkShape(raw);
  if (shape) return { ok: false, error: `This backup is damaged, so nothing was imported: ${shape}` };

  let vault: Vault;
  try {
    // Only the collections a vault has; anything else in the file is left out.
    const picked = Object.fromEntries(COLLECTIONS.filter((c) => c in raw).map((c) => [c, structuredClone(raw[c])]));
    vault = migrate({ ...picked, version } as Partial<Vault>);
  } catch (error) {
    return { ok: false, error: `This backup couldn’t be brought up to date, so nothing was imported (${error instanceof Error ? error.message : 'it isn’t in a shape Ballad knows'}).` };
  }
  const fields = checkFields(vault);
  if (fields) return { ok: false, error: `This backup is damaged, so nothing was imported: ${fields}` };
  return { ok: true, vault, summary: summarize(vault, version) };
}

/** Its collections are maps of records by id; no key anywhere is __proto__; nothing nests absurdly deep. Null if so, else what's wrong. */
function checkShape(raw: Loose): string | null {
  for (const collection of COLLECTIONS) {
    if (!(collection in raw)) continue;
    const records = raw[collection];
    if (!isObject(records)) return `its ${collection} aren’t a list of records.`;
    for (const [key, record] of Object.entries(records)) {
      if (!isObject(record)) return `one of its ${collection} isn’t a record.`;
      if (typeof record.id !== 'string' || !record.id || record.id.length > MAX_ID || record.id !== key || key in Object.prototype) return `one of its ${collection} has a missing or wrong id.`;
      for (const stamp of ['createdAt', 'updatedAt'] as const) if (stamp in record && typeof record[stamp] !== 'string') return `${what(collection, record)} has a wrong ${stamp}.`;
      if (record.deletedAt != null && typeof record.deletedAt !== 'string') return `${what(collection, record)} has a wrong deletedAt.`;
    }
  }
  // Every key, at every depth (no recursion: a hostile file can't overflow the stack).
  const stack: [unknown, number][] = [[raw, 0]];
  while (stack.length) {
    const [value, depth] = stack.pop()!;
    if (typeof value !== 'object' || value === null) continue;
    if (depth > MAX_DEPTH) return 'something in it is nested deeper than any record Ballad makes.';
    for (const key of Object.keys(value)) {
      if (key === '__proto__') return 'it has a key (__proto__) no Ballad record has.';
      stack.push([(value as Loose)[key], depth + 1]);
    }
  }
  return null;
}

const what = (collection: string, record: Loose) => `the ${collection.replace(/s$/, '')} “${String(record.name ?? record.title ?? record.id).slice(0, 60)}”`;

type Kind = 'string' | 'number' | 'boolean' | 'object' | 'array' | 'strings' | 'records' | 'string?' | 'id?';
/** The fields the app reads without checking, by collection: a record without them (or with the wrong type) would break a screen. */
const FIELDS: Partial<Record<Collection, Record<string, Kind>>> = {
  worlds: { name: 'string', section: 'string', order: 'number', genre: 'string?', summary: 'string?', era: 'string?' },
  books: { worldId: 'id?', title: 'string', order: 'number' },
  parts: { bookId: 'string', title: 'string', order: 'number' },
  scenes: { bookId: 'string', partId: 'string', title: 'string', content: 'array', links: 'strings', text: 'string', note: 'string?', when: 'string?' },
  entries: { worldId: 'string', kind: 'string', name: 'string', specs: 'records', about: 'string?', tagline: 'string?', group: 'string?' },
  relationships: { worldId: 'string', fromId: 'string', toId: 'string', label: 'string?' },
  storylines: { worldId: 'string', name: 'string', order: 'number' },
  events: { worldId: 'string', storylineId: 'string', title: 'string', year: 'number', links: 'strings' },
  shots: { worldId: 'string', sceneId: 'string', order: 'number' },
  shootDays: { worldId: 'string', sceneIds: 'strings', date: 'string' },
  budget: { worldId: 'string', estimate: 'number', actual: 'number' },
  pcs: { worldId: 'id?', name: 'string', abilities: 'object', hp: 'object', slots: 'array', attacks: 'records', spells: 'records', inventory: 'records', conditions: 'strings' },
  monsters: { worldId: 'id?', name: 'string', abilities: 'object', actions: 'records' },
  encounters: { worldId: 'string', name: 'string', combatants: 'records' },
  maps: { worldId: 'id?', name: 'string', image: 'string', pins: 'records' },
  writingMaps: { worldId: 'string', name: 'string', pins: 'records' },
  arcs: { worldId: 'string', name: 'string', beats: 'object' },
  research: { worldId: 'string', title: 'string', tags: 'strings', links: 'strings' },
  playScenes: { worldId: 'string', name: 'string' },
  tokens: { worldId: 'string', sceneId: 'string', x: 'number', y: 'number', conditions: 'strings' },
  inks: { strokes: 'records' },
  marks: { worldId: 'string', strokes: 'records' },
  shares: { worldId: 'string', sourceId: 'string', snapshot: 'object', recipients: 'strings' },
  boards: { worldId: 'string', cards: 'records', frames: 'records', lines: 'records' },
  randomTables: { worldId: 'string', name: 'string', mode: 'string', die: 'string', rows: 'records' },
  macros: { worldId: 'string', accountId: 'string', name: 'string', text: 'string', order: 'number' },
};

const fits = (value: unknown, kind: Kind) => {
  switch (kind) {
    case 'string?':
      return value === undefined || typeof value === 'string';
    case 'id?':
      return value === undefined || value === null || typeof value === 'string';
    case 'array':
      return Array.isArray(value);
    case 'strings':
      return Array.isArray(value) && value.every((v) => typeof v === 'string');
    case 'records':
      return Array.isArray(value) && value.every(isObject);
    case 'object':
      return isObject(value);
    default:
      return typeof value === kind;
  }
};

const KIND_WORDS: Record<Kind, string> = { string: 'text', 'string?': 'text', 'id?': 'an id', number: 'a number', boolean: 'yes or no', object: 'a record', array: 'a list', strings: 'a list of text', records: 'a list of records' };

/** The fields the app relies on are there, of the right types. Null if so, else what's wrong. */
function checkFields(vault: Vault): string | null {
  for (const [collection, fields] of Object.entries(FIELDS) as [Collection, Record<string, Kind>][]) {
    for (const record of Object.values(vault[collection] as Record<string, Loose>)) {
      for (const [field, kind] of Object.entries(fields)) if (!fits(record[field], kind)) return `${what(collection, record)} has no proper ${field} (it should be ${KIND_WORDS[kind]}).`;
    }
  }
  for (const w of Object.values(vault.worlds)) if (!['writing', 'film', 'tabletop'].includes(w.section)) return `${what('worlds', w)} is in a section Ballad doesn’t have (${String(w.section).slice(0, 30)}).`;
  return null;
}

// ── What's in it ─────────────────────────────────────────────────────────

const live = <T extends { deletedAt?: string | null }>(records: Record<string, T>) => Object.values(records).filter((r) => !r.deletedAt);
const SECTION_ORDER: WorldSection[] = ['writing', 'film', 'tabletop'];

/** The keys whose text is a file beside the vault (a picture or a track), not a data: URL or a web address. */
const FILE_KEYS = new Set(['image', 'frame', 'base', 'scan', 'file', 'src', 'photos']);
const isFile = (v: unknown): v is string => typeof v === 'string' && /^[\w.-]+\.\w{2,5}$/.test(v);

/** Every picture and track file its records name. */
export function filesNamed(vault: Vault): Set<string> {
  const out = new Set<string>();
  const stack: unknown[] = COLLECTIONS.map((c) => vault[c]);
  while (stack.length) {
    const value = stack.pop();
    if (typeof value !== 'object' || value === null) continue;
    for (const [key, v] of Object.entries(value)) {
      if (FILE_KEYS.has(key)) for (const f of Array.isArray(v) ? v : [v]) if (isFile(f)) out.add(f);
      if (typeof v === 'object' && v !== null) stack.push(v);
    }
  }
  return out;
}

function summarize(vault: Vault, version: number): BackupSummary {
  const books = live(vault.books);
  const scenes = live(vault.scenes);
  const worlds = live(vault.worlds)
    .sort((a, b) => SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section) || a.order - b.order)
    .map((w): WorldSummary => {
      const mine = new Set(books.filter((b) => b.worldId === w.id).map((b) => b.id));
      const of = <C extends Collection>(c: C) => live(vault[c] as Record<string, { worldId?: string | null; deletedAt?: string | null }>).filter((r) => r.worldId === w.id).length;
      const counts = [
        { label: w.section === 'tabletop' ? 'Sessions' : 'Scenes', n: scenes.filter((s) => mine.has(s.bookId) && s.kind !== 'note').length },
        { label: w.section === 'film' ? 'Cast, Crew & Locations' : 'Entries', n: of('entries') },
        ...(w.section === 'tabletop' ? [{ label: 'Characters', n: of('pcs') }, { label: 'Encounters', n: of('encounters') }] : []),
        ...(w.section === 'film' ? [{ label: 'Shots', n: of('shots') }] : []),
        { label: 'Maps', n: of('maps') + of('writingMaps') },
        { label: 'Boards', n: of('boards') },
      ].filter((c) => c.n);
      return { id: w.id, name: w.name.trim() || 'Untitled', section: w.section, counts };
    });
  const trashed = COLLECTIONS.reduce((n, c) => n + Object.values(vault[c] as Record<string, { deletedAt?: string | null }>).filter((r) => r.deletedAt).length, 0);
  return { version, worlds, characters: ownCharacters(vault).length, trashed, files: filesNamed(vault).size };
}

/** Your characters (Player view) in no campaign of the vault: they come along with its worlds. */
const ownCharacters = (vault: Vault) => live(vault.pcs).filter((pc) => pc.mine && !(pc.worldId && live(vault.worlds).some((w) => w.id === pc.worldId)));

// ── Add Its Worlds ───────────────────────────────────────────────────────

/** Not anyone's world: the writing log, your homebrew and pictures of Library things, the Library's arrangement. Never added. */
const NOT_WORLDS: Collection[] = ['days', 'spells', 'items', 'pictures', 'libraryLayouts'];

export type AddResult = { vault: Vault; worlds: World[]; characters: number; records: number };

/**
 * The vault with copies of the backup's worlds beside its own: every world
 * not deleted, with everything in it, and your characters in no campaign
 * (with their journals, maps and creatures). Every record gets a new id, and
 * every link to another record is pointed at its copy (a link to something
 * the backup doesn't have, or doesn't bring, points nowhere). Nothing here
 * is changed. A track the backup's scenes use is the one here when it's the
 * same file, else a copy. The copies are no one's table: a campaign starts
 * with no players, invites or scene playing.
 */
export function addWorlds(current: Vault, backup: Vault): AddResult {
  const worlds = live(backup.worlds);
  const worldIds = new Set(worlds.map((w) => w.id));
  const characters = ownCharacters(backup);
  const characterIds = new Set(characters.map((pc) => pc.id));

  // What comes: what's in those worlds, and your characters' own things.
  const bring = new Map<Collection, AnyRecord[]>();
  const has = (c: Collection, id: string) => bring.get(c)?.some((r) => r.id === id) ?? false;
  const take = (c: Collection, test: (r: AnyRecord) => boolean) => bring.set(c, [...(bring.get(c) ?? []), ...live(backup[c] as Record<string, AnyRecord>).filter((r) => test(r) && !has(c, r.id))]);
  const inWorld = (r: AnyRecord) => typeof r.worldId === 'string' && worldIds.has(r.worldId);
  take('worlds', (r) => worldIds.has(r.id));
  take('pcs', (r) => inWorld(r) || characterIds.has(r.id));
  // A character's own things (a journal, maps, creatures) go with them, in a campaign or not.
  const pcIds = new Set(bring.get('pcs')!.map((pc) => pc.id));
  const theirs = (r: AnyRecord) => typeof r.characterId === 'string' && pcIds.has(r.characterId);
  take('books', (r) => inWorld(r) || theirs(r));
  const bookIds = new Set(bring.get('books')!.map((b) => b.id));
  take('parts', (r) => bookIds.has(String(r.bookId)));
  take('scenes', (r) => bookIds.has(String(r.bookId)));
  const sceneIds = new Set(bring.get('scenes')!.map((s) => s.id));
  for (const c of COLLECTIONS) {
    if (['worlds', 'pcs', 'books', 'parts', 'scenes', 'inks', 'copies', 'music', ...NOT_WORLDS].includes(c)) continue;
    take(c, (r) => inWorld(r) || theirs(r));
  }
  const ids = (c: Collection) => new Set((bring.get(c) ?? []).map((r) => r.id));
  const [entryIds, researchIds, shareIds] = [ids('entries'), ids('research'), ids('shares')];
  take('inks', (r) => inWorld(r) || sceneIds.has(String(r.pageId)) || entryIds.has(String(r.entryId)) || researchIds.has(String(r.researchId)) || worldIds.has(String(r.scratchFor)));
  take('copies', (r) => shareIds.has(String(r.shareId)));

  // New ids for everything the backup has (brought or not), so no copy can point back at a record here.
  const map = new Map<string, string>();
  for (const c of COLLECTIONS) {
    if (NOT_WORLDS.includes(c) || c === 'music' || c === 'copies') continue;
    for (const id of Object.keys(backup[c])) map.set(id, newId());
  }
  // The music they play: the same file here is the same track.
  const used = new Set<string>();
  for (const list of bring.values()) for (const r of list) collectStrings(r, used);
  const tracks: AnyRecord[] = [];
  for (const track of live(backup.music)) {
    if (!used.has(track.id)) continue;
    const same = live(current.music).find((t) => t.file === track.file);
    if (same) map.set(track.id, same.id);
    else {
      map.set(track.id, newId());
      tracks.push(track as unknown as AnyRecord);
    }
  }
  if (tracks.length) bring.set('music', tracks);

  const out: Vault = { ...current };
  const taken = new Set(live(current.worlds).map((w) => `${w.section}\n${w.name.trim().toLowerCase()}`));
  let order = Math.max(-1, ...live(current.worlds).map((w) => w.order));
  const made: World[] = [];
  let records = 0;
  for (const [c, list] of bring) {
    const into = { ...(out[c] as Record<string, unknown>) };
    for (const r of list) {
      const copy = remap(r, map) as AnyRecord;
      delete copy.sample;
      if (c === 'copies') copy.id = `${map.get(String(r.shareId)) ?? r.shareId}:${map.get(String(r.pcId)) ?? r.pcId}`;
      if (c === 'worlds') {
        const w = copy as unknown as World;
        w.order = ++order;
        // Beside one of the same name, it says where it came from.
        if (taken.has(`${w.section}\n${w.name.trim().toLowerCase()}`)) w.name = `${w.name} (From Backup)`;
        if (w.tabletop) w.tabletop = { ...w.tabletop, members: [], invites: [], declined: [], live: null, frozen: null };
        made.push(w);
      }
      if (c === 'pcs') {
        delete copy.ownerAccountId;
        // Their campaign, if it came along; else (another's campaign) in none.
        if (copy.worldId && !worlds.some((w) => map.get(w.id) === copy.worldId)) copy.worldId = null;
      }
      into[copy.id] = copy;
      records++;
    }
    (out as Record<string, unknown>)[c] = into;
  }
  return { vault: out, worlds: made, characters: characters.length, records };
}

/** Every string anywhere in it (and every key), to find which tracks are used. */
function collectStrings(value: unknown, into: Set<string>) {
  const stack = [value];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === 'string') into.add(v);
    else if (typeof v === 'object' && v !== null) {
      for (const [k, x] of Object.entries(v)) {
        into.add(k);
        stack.push(x);
      }
    }
  }
}

/**
 * A copy with every id in it pointed at its new one: a string that's
 * exactly an id (a link: worldId, povId, a mention's entryId, a list of
 * links), and a key that is (the relationship web, an arc's beats, a call
 * sheet's people). Other text is left as it is.
 */
export function remap(value: unknown, map: Map<string, string>): unknown {
  if (typeof value === 'string') return map.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => remap(v, map));
  if (!isObject(value)) return value;
  const out: Loose = {};
  for (const [k, v] of Object.entries(value)) Object.defineProperty(out, map.get(k) ?? k, { value: remap(v, map), enumerable: true, writable: true, configurable: true });
  return out;
}
