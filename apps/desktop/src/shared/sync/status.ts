/**
 * status.ts — how your synced projects stand (main/sync/projects.ts), as the page shows it: the status bar, a project's
 * Sync dialog, and Settings → Sync.
 */

/** The project that isn't a world: your spells, items, pictures, music and word counts (main/sync/project.ts ACCOUNT). */
export const ACCOUNT_PROJECT = 'account';

/**
 *   step      this computer and the cloud have the same
 *   syncing   on its way
 *   waiting   something came for what's being typed in, or couldn't all go; tried again shortly
 *   offline   the cloud can't be reached; what you change goes when it can
 *   table     a campaign online: the table keeps it (the sync goes on once it's offline)
 *   update    a newer Ballad changed it: this one has to be updated first
 *   full      no room left for your projects' records
 *   problem   something else went wrong; tried again
 *   off       not synced on this computer
 */
export type SyncState = 'step' | 'syncing' | 'waiting' | 'offline' | 'table' | 'update' | 'full' | 'problem' | 'off';

export type ProjectHere = {
  /** Its world's id, or ACCOUNT_PROJECT. */
  id: string;
  name: string;
  section: string;
  /** It's on this computer; it's in the cloud. */
  here: boolean;
  cloud: boolean;
  state: SyncState;
  /** Pictures and audio go with it (this computer's choice). */
  media: boolean;
  /** When this computer and the cloud last had the same (ms). */
  at: number | null;
  /** Files that didn't fit in your storage; ones still to come. */
  left: number;
  coming: number;
  /** Records too big to send, by name. */
  tooBig: string[];
};

export type SyncHere = { available: boolean; why: string | null; /** Every project syncs, new ones too. */ all: boolean; projects: ProjectHere[] };

/** More of one project, as its dialog opens: what it takes in the cloud (null: couldn't be asked), and what Undo Last Sync would put back. */
export type SyncDetail = { room: { records: number; files: number; most: number } | null; undo: { at: string; replaced: number; deleted: number } | null; /** What was changed on two computers and brought together lately, newest first. */ merged: MergedLine[] };

/** `clash`: the same thing in it was changed on both: where the one that isn't there is (null: nothing met). */
export type MergedLine = { name: string; at: string; clash: 'revision' | 'copy' | 'undo' | null };
export const WHERE: Record<'revision' | 'copy' | 'undo', string> = { revision: 'The other is in the scene’s revisions.', copy: 'The other is on a board of its own beside it.', undo: 'Undo Last Sync puts back what was here.' };

export const STATE_TEXT: Record<SyncState, string> = { step: 'In Step', syncing: 'Syncing', waiting: 'Waiting', offline: 'Offline', table: 'Online Table', update: 'Update Ballad', full: 'No Room', problem: 'Trying Again', off: 'Off' };
