/**
 * check.ts — whether what came to a player's computer from a campaign online
 * is what it says it is (docs/shared-table.md, "What isn't trusted"). It
 * opened with the table's key and carries the GM's signature, so the GM's
 * computer wrote it; it's still only data, and a record that isn't shaped
 * right is never put before Play's window (it would fall over on it).
 *
 * Only what Play counts on is looked at, and nothing's changed: a change
 * passes as it is or doesn't. Ids name records, never a path; a picture's or
 * a track's file is a name in the GM's media folder (or a data: picture),
 * never a path or an address to fetch. Libretto's shared/cloud/check.ts is
 * the pattern.
 */
import type { TableChange } from '../ipc';
import { manifestHolds, mediaKind } from './media';
import { isTableMessage, type RecordsView } from './protocol';

/** The collections a campaign online shows (main/table/referee.ts onlineView), the GM's vault version, and what's said of its files (media: phase 4, never shown to Play's window). */
export const ONLINE_COLLECTIONS = new Set(['worlds', 'playScenes', 'tokens', 'handouts', 'marks', 'templates', 'tableLog', 'gameLog', 'pcs', 'macros', 'music', 'monsters', 'entries', 'meta', 'media']);

const DEEPEST = 60;
const RECORD_MOST = 1_500_000;
const ID = /^[\w-]{1,200}$/;
const FILE = /^(?!.*\.\.)[^/\\:\0]{1,200}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, most = 200_000) => typeof v === 'string' && v.length <= most;
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const maybe = (v: unknown, test: (v: unknown) => boolean) => v === undefined || v === null || test(v);

/** JSON that can be walked: not too deep, and no key that means something to JavaScript. */
export function walkable(v: unknown, depth = 0, deepest = DEEPEST): boolean {
  if (depth > deepest) return false;
  if (Array.isArray(v)) return v.length <= 100_000 && v.every((x) => walkable(x, depth + 1, deepest));
  if (isObj(v)) return Object.keys(v).every((k) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype' && walkable(v[k], depth + 1, deepest));
  return true;
}

/** A picture: a file beside the GM's vault (by name), a data: picture, or none. */
const picture = (v: unknown) => v === undefined || v === null || v === '' || (typeof v === 'string' && (v.startsWith('data:image/') ? v.length <= 4_000_000 : FILE.test(v)));

/** What each collection's records must have, as far as Play goes. */
const SHAPES: Record<string, (r: Record<string, unknown>, worldId: string) => boolean> = {
  worlds: (r, w) => r.id === w && (r.section === 'tabletop' || r.section === 'dnd') && maybe(r.name, (n) => str(n, 500)) && maybe(r.tabletop, isObj),
  playScenes: (r, w) => r.worldId === w && maybe(r.name, (n) => str(n, 500)) && picture(r.image) && maybe(r.walls, Array.isArray),
  tokens: (r, w) => r.worldId === w && str(r.sceneId, 200) && num(r.x) && num(r.y) && picture(r.image) && maybe(r.effects, Array.isArray),
  handouts: (r, w) => r.worldId === w && str(r.sceneId, 200) && picture(r.image) && maybe(r.text, (t) => str(t)),
  marks: (r, w) => r.worldId === w && str(r.sceneId, 200) && Array.isArray(r.strokes),
  templates: (r, w) => r.worldId === w && str(r.sceneId, 200),
  tableLog: (r, w) => r.worldId === w && str(r.accountId, 200) && maybe(r.text, (t) => str(t)) && maybe(r.to, (t) => Array.isArray(t) && t.every((x) => str(x, 200))),
  gameLog: (r, w) => r.worldId === w && maybe(r.accountId, (a) => str(a, 200)),
  pcs: (r, w) => r.worldId === w && maybe(r.name, (n) => str(n, 500)) && picture(r.image),
  macros: (r, w) => r.worldId === w && str(r.accountId, 200),
  music: (r) => maybe(r.file, (f) => typeof f === 'string' && FILE.test(f)) && maybe(r.name, (n) => str(n, 500)),
  monsters: (r) => picture(r.image),
  entries: (r) => picture(r.image),
  meta: (r) => Number.isSafeInteger(r.version),
  media: (r) => manifestHolds(r, String(r.id)),
};

/** One change from the GM's computer, as a campaign online (`worldId`) may have it: a known collection, an id that's an id, and a record shaped as Play counts on (or null: gone). */
export function changeHolds(c: unknown, worldId: string): c is TableChange {
  if (!isObj(c) || typeof c.collection !== 'string' || !ONLINE_COLLECTIONS.has(c.collection) || typeof c.id !== 'string' || !(c.collection === 'media' ? mediaKind(c.id) : ID.test(c.id))) return false;
  if (c.record === null) return true;
  if (!isObj(c.record) || (c.collection !== 'meta' && c.record.id !== c.id) || !walkable(c.record)) return false;
  if (JSON.stringify(c.record).length > RECORD_MOST) return false;
  return SHAPES[c.collection]!(c.record, worldId);
}

/** A records view from the GM's computer for `audience`: the protocol's message, for them, every change holding (changeHolds). */
export function viewHolds(m: unknown, audience: string, worldId: string): m is RecordsView {
  return isTableMessage(m) && m.type === 'records' && m.to === audience && m.changes.length <= 1000 && m.changes.every((c) => changeHolds(c, worldId));
}
