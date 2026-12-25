/**
 * media.ts — maps and music at a campaign online (docs/shared-table.md, phase
 * 4): which files a player's view refers to, what a file's bytes say it is,
 * and what the GM's computer tells a player about each one (a manifest, a
 * record of the table's like any other, sealed for its audience).
 *
 * A picture or a track is a file beside a vault, named by the app
 * (`<uuid>.<ext>`: main/media.ts serves only such names). A file that comes
 * with every copy of Ballad (the Library's bundled maps and free music) is
 * named by what it is in the Library, never uploaded; any other is sealed on
 * the GM's computer with a key of its own, which travels only in its
 * manifest, and fetched by the players who need it.
 */

/** A picture's file name (main/media.ts: maps, portraits, creatures, handouts). */
export const IMAGE_FILE = /^[a-f0-9-]{36}\.(png|jpe?g|webp|gif|svg)$/i;
export const AUDIO_EXTENSIONS = ['mp3', 'ogg', 'oga', 'opus', 'wav', 'm4a', 'aac', 'flac', 'webm'] as const;
/** A track's file name. */
export const AUDIO_FILE = new RegExp(`^[a-f0-9-]{36}\\.(${AUDIO_EXTENSIONS.join('|')})$`, 'i');
/** A file of the Library's that comes with Ballad (public/library/maps and music). */
export const LIBRARY_FILE = /^(maps\/[a-z0-9-]+\.(png|jpg)|music\/[a-z0-9-]+\.mp3)$/;

/**
 * A map's catalog address (phase 6): Dyson Logos's map images, which every copy of Ballad can fetch (the Library's
 * download, main/media.ts), so a map from there is named by it at a table, not uploaded.
 */
export const CATALOG_URL = /^https:\/\/dysonlogos\.blog\/wp-content\/uploads\/\d{4}\/\d{2}\/[A-Za-z0-9._-]+\.(png|jpe?g)$/i;

export type MediaKind = 'maps' | 'music';
export const mediaKind = (name: string): MediaKind | null => (IMAGE_FILE.test(name) ? 'maps' : AUDIO_FILE.test(name) ? 'music' : null);

// ── Room ────────────────────────────────────────────────────────────────────
// The same numbers as the suite's migrations (ballad.max_file_bytes and the rest: made in 0038, lowered in 0043 to fit
// the project's plan, 1 GB of files and 0.5 GB of database for every app of the suite together), which is what holds
// them: these are for saying so before an upload is refused, and for the GM's Online card.

/** The most one file may be (the bucket's own limit: 50 MB, sealed). */
export const FILE_MOST = 50 * 1024 * 1024 - 4096;
/** The most a table's files may come to (250 MB), and all of one GM's tables' together (500 MB). */
export const TABLE_FILES_MOST = 250 * 1024 ** 2;
export const GM_FILES_MOST = 500 * 1024 ** 2;
/** All of one person's own files together (phase 5: their characters' portraits, maps and creatures, synced between their computers): max_own_file_bytes, 100 MB. */
export const OWN_FILES_MOST = 100 * 1024 ** 2;
/** A table's sealed records together (its views, and the campaign as the referee keeps it), and a person's own: max_bytes and max_own_bytes, 32 MB each. */
export const TABLE_RECORDS_MOST = 32 * 1024 ** 2;
export const OWN_RECORDS_MOST = 32 * 1024 ** 2;
/**
 * What one player's computer may put at a table (phase 6: a brought character's portrait, their token's picture, an
 * intent too big to go live), all of it together: max_player_file_bytes, 25 MB. It counts toward the table's room too.
 */
export const PLAYER_FILES_MOST = 25 * 1024 ** 2;
/** A table's file a player's computer keeps that no view has referred to for this long is deleted (it comes again if it's shown again). */
export const KEPT_UNUSED_FOR = 30 * 24 * 3_600_000;
/** A file no view refers to any more is deleted after this long (a scene shown again next week isn't sent again). */
export const UNUSED_FOR = 7 * 24 * 3_600_000;

/** What the GM's Online card shows of a table's room: used and the limit, for the table and all the GM's tables; what's biggest; what didn't fit. */
export type TableRoom = { used: number; most: number; gmUsed: number; gmMost: number; biggest: { name: string; size: number }[]; refused: string[] };

// ── What a view refers to ───────────────────────────────────────────────────

/** Every media file a view's records refer to (any value that is a file's name): its pictures and its tracks. */
export function mediaIn(records: Iterable<unknown>): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 40) return;
    if (typeof v === 'string') {
      if (v.length <= 60 && mediaKind(v)) out.add(v);
    } else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1);
  };
  for (const r of records) walk(r, 0);
  return out;
}

// ── A manifest ──────────────────────────────────────────────────────────────

/**
 * What a player is told of one file (the collection 'media', id: the file's name): what it is (its kind, size, type,
 * and a hash of its bytes, to check what comes), and where it is: the Library's own file (`lib`), or a sealed object
 * at the table (`o`, its key `k`), or nowhere (`missing`: 'room', the table had no room for it; 'gone', the GM's
 * computer hasn't the file). Phase 6: or its catalog address (`url`: a Dyson Logos map, which a player's Ballad fetches
 * from there as the GM's did), with the sealed object too once a player's computer couldn't (it asked: `want`).
 */
export type Manifest = { id: string; kind: MediaKind; n: number; h: string; t: string; lib?: string; o?: string; k?: string; url?: string; missing?: 'room' | 'gone' };

/** Whether a manifest from the GM's computer is shaped as one (for the file `id`). */
export function manifestHolds(r: unknown, id: string): r is Manifest {
  const m = r as Partial<Manifest> | null;
  if (!m || typeof m !== 'object' || m.id !== id || mediaKind(id) !== m.kind) return false;
  if (!Number.isSafeInteger(m.n) || m.n! < 0 || m.n! > FILE_MOST || typeof m.h !== 'string' || !/^[\w-]{43}$/.test(m.h) || typeof m.t !== 'string' || m.t.length > 20) return false;
  if (m.missing !== undefined) return (m.missing === 'room' || m.missing === 'gone') && m.lib === undefined && m.o === undefined;
  if (m.lib !== undefined) return typeof m.lib === 'string' && LIBRARY_FILE.test(m.lib) && m.lib.startsWith(`${m.kind}/`) && m.o === undefined;
  if (m.url !== undefined && (typeof m.url !== 'string' || m.kind !== 'maps' || !CATALOG_URL.test(m.url))) return false;
  if (m.url !== undefined && m.o === undefined && m.k === undefined) return true;
  return typeof m.o === 'string' && /^[0-9a-f]{32}$/.test(m.o) && typeof m.k === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(m.k);
}

// ── What a file's bytes say it is ───────────────────────────────────────────

/** What the first bytes of a file say it is (its type, by its bytes, never its name), or null. */
export function sniff(b: Uint8Array): string | null {
  const at = (i: number, ...xs: number[]) => xs.every((x, j) => b[i + j] === x);
  const text = (i: number, s: string) => at(i, ...[...s].map((c) => c.charCodeAt(0)));
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpg';
  if (text(0, 'GIF87a') || text(0, 'GIF89a')) return 'gif';
  if (text(0, 'RIFF') && text(8, 'WEBP')) return 'webp';
  if (text(0, 'RIFF') && text(8, 'WAVE')) return 'wav';
  if (text(0, 'OggS')) return 'ogg';
  if (text(0, 'fLaC')) return 'flac';
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return 'webm';
  if (text(4, 'ftyp')) return 'mp4';
  if (text(0, 'ID3') || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return 'mpeg';
  // An SVG: text that is XML with an <svg> in its first bytes.
  const head = new TextDecoder().decode(b.subarray(0, 512)).trimStart().toLowerCase();
  if ((head.startsWith('<?xml') || head.startsWith('<svg') || head.startsWith('<!--')) && head.includes('<svg')) return 'svg';
  return null;
}

/** What each file name's ending may hold, by its bytes. */
const FITS: Record<string, string[]> = { png: ['png'], jpg: ['jpg'], jpeg: ['jpg'], gif: ['gif'], webp: ['webp'], svg: ['svg'], mp3: ['mpeg'], aac: ['mpeg', 'mp4'], m4a: ['mp4'], ogg: ['ogg'], oga: ['ogg'], opus: ['ogg'], wav: ['wav'], flac: ['flac'], webm: ['webm'] };

/** Whether a file's bytes are what its name says (a picture for a picture, that kind of picture; a track for a track). */
export function bytesFit(name: string, bytes: Uint8Array): boolean {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const type = sniff(bytes);
  return type !== null && (FITS[ext] ?? []).includes(type);
}
