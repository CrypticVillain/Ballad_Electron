/**
 * What a project's sync (main/sync) hands the window that owns the vault (stores/vault.ts takeSync), and what it
 * answers. The sync worked from the vault as it was a moment ago, so each change says what it replaces: if the window
 * has something else there by now (a word typed meanwhile), or somebody's typing in that scene, it's left, and the
 * sync settles it again with what's there then.
 */
export type SyncChange = {
  collection: string;
  id: string;
  /** What the sync found here (null: nothing). */
  before: unknown;
  /** What to put in its place (null: deleted for good). */
  record: unknown;
  /** Taken only if that other change (`<collection>/<id>`) was: a scene's revision goes with the scene. */
  needs?: string;
  /** The same thing in it was changed on two computers: where the one that lost is (a scene's revisions, a copy of the board, or only what Undo Last Sync keeps). */
  clash?: 'revision' | 'copy' | 'undo';
};

/** Which were taken, by `<collection>/<id>`, once they're on the disk. The rest were left. */
export type SyncTaken = { taken: string[] };

/**
 * How far a project's sync had come, written into the vault by each sync that changes something (the vault's `synced`:
 * project → mark). The sync remembers it too: a vault whose mark is older than the sync remembers was put back from a
 * backup, whatever its records' dates say (something may have been written in it since).
 */
export type SyncMark = { project: string; mark: string };

/** Ballad's Delete Forever, remembered: `<collection>/<id>` → when. */
export type Deleted = Record<string, string>;

/** How long a Delete Forever is remembered. A computer that hasn't synced for longer gives the record back rather than losing one. */
export const DELETED_KEPT = 180 * 86_400_000;

/**
 * A time for a change that's later than what it changes, whatever this computer's clock says: two computers' clocks
 * differ, and a change must never look older than what it was made from (that's how a restored backup is told apart
 * from new writing).
 */
export function stampAfter(before: unknown, now = new Date().toISOString()): string {
  const was = (before as { updatedAt?: unknown } | null | undefined)?.updatedAt;
  if (typeof was !== 'string' || was < now) return now;
  const t = Date.parse(was);
  return Number.isNaN(t) ? now : new Date(t + 1).toISOString();
}
