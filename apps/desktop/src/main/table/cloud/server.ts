/**
 * server.ts — what the table asks of the cloud (the suite's migration 0038,
 * `ballad` schema: docs/shared-table.md), and its live channel. The GM's
 * computer (host.ts) and a player's (guest.ts) know only this:
 *
 *   supabase.ts     the real one, over Supabase's API and Realtime
 *                   (0040: a Co-GM runs the table; 0045: the directed topics, a quiet write, less room; 0047: a
 *                   Co-GM's computer that runs the table deletes its files; 0052: files on Cloudflare R2)
 *   fakeServer.ts   one in memory, for the tests (it keeps 0038's rules)
 *   wire.ts         the in-memory one over HTTP, for the end-to-end tests (two copies of Ballad)
 *
 * Patterned on Libretto's main/cloud/server.ts (December 2026). Everything
 * handed over is sealed already; everything that comes back is bytes that
 * may or may not open, and is checked before it's used.
 */
import type { Bytes } from '../../../shared/cloud/seal';
import { CloudError } from '../../cloud/failure';
import type { StorageServer } from '../../cloud/storage';
import type { ProjectCloud } from '../../sync/server';
export { CloudError };

export type TableRole = 'gm' | 'player';
/** What you are at a table: its GM, a player let in, a newcomer waiting to be, or nothing. */
export type Standing = TableRole | 'waiting' | null;

export type SpaceRow = { id: string; owner: string; epoch: number; role: TableRole; admitted: boolean; /** A player the GM named Co-GM (0038 members.cogm): they may run the table when no computer of the GM's does. */ cogm?: boolean };
export type KeyRow = { epoch: number; sealed: Bytes };
export type MemberRow = { user: string; role: TableRole; admitted: boolean; hello: Bytes | null; cogm?: boolean };
/**
 * A record as the server has it: `audience` is 'table', one player's id, or 'referee' (the referee's own: the campaign's
 * play state and the referee key's copies, which only the GM and Co-GMs read).
 */
export type RecordRow = { audience: string; id: string; sealed: Bytes; version: number; epoch: number };
/** A record to write, in place of version `base` (0: none yet). */
export type RecordPut = { audience: string; id: string; sealed: Bytes; base: number };
export type InvitePeek = { space: string; invite: string; owner: string; card: Bytes; mine: Standing };
/** A sealed file at a table (phase 4: maps and music): its audience's folder ('table', or one player's id) and its name (a keyed hash: 32 hex). */
export type FileAt = { audience: string; name: string };
export type FileRow = FileAt & { size: number };
/** A table's room for files, and its GM's cloud storage, for every app (bytes used, and the most; a Co-GM is told only what's left there). */
export type FileRoom = { used: number; most: number; gmUsed: number; gmMost: number };

/**
 * Which of the GM's computers runs a table now (phase 6: one referee at a time): its id (a computer's own, made on it),
 * its term (one more each time a computer takes the table over: what the server checks each write against), and what
 * the referee keeps for the next (sealed with the GM's account key: the intents taken, who's at the table).
 */
export type RefereeRow = { computer: string; term: number; state: Bytes | null; /** Who took it last (the GM, or a Co-GM). */ user?: string | null };

/** The referee's own audience at a table (0038: records only the GM and Co-GMs read and write). */
export const REFEREE_AUDIENCE = 'referee';

/**
 * One of your own records (phase 5: what syncs between your computers, your characters, their journals, their maps
 * and creatures, the tables you've joined): its id (a keyed hash), sealed with your account key, and its version.
 */
export type OwnRow = { id: string; sealed: Bytes; version: number };
/** One of your own records to write, in place of version `base` (0: none yet). */
export type OwnPut = { id: string; sealed: Bytes; base: number };

/** What happens on a table's live channel ('records', 'people': the server telling everyone something changed, nothing about what). */
export type ChannelEvent = { event: string; payload: Record<string, unknown> };

/**
 * A table's topics (phase 10: a lighter table). Supabase counts a message once for whoever sends it and once for each
 * computer that hears it, so what only one computer can open isn't said to all of them:
 *
 *   ballad-table:<space>             the table's: everyone let in hears it and speaks on it
 *   ballad-table:<space>:<person>    one person's (their id): only their computers hear it; they, the GM and the
 *                                    Co-GMs speak on it (a verdict, a view for them alone)
 *   ballad-table:<space>:gm          the referees': only the GM's and the Co-GMs' computers hear it; anyone let in
 *                                    speaks on it (an intent, an ask, a want)
 *
 * Whose rules those are: the suite's migration 0045 (and fakeServer.ts, for the tests).
 */
export const GM_TOPIC = 'gm';
/** Which topics a computer listens on besides the table's own: its person's (`mine`), and the referees' (`gm`: a computer that may run the table). */
/**
 * `as`: the session this computer speaks as, which the server lists to the others while it's connected (live.ts Roll):
 * the list comes to `heard` as the event `roll` whenever somebody comes or goes.
 */
export type Hears = { mine?: boolean; gm?: boolean; as?: string };

/**
 * A table's live channel (`ballad-table:<space>` and the topics above, as one): only the people let in hear it or
 * speak on it. Whether you may is checked as you join (as Realtime's private channels are): somebody taken out later
 * still hears what's sent with the key they have, which is why the table gets a new one.
 */
export interface TableChannel {
  /** Joins: what comes is handed to `heard`; `status` says whether it's listening. */
  join(heard: (message: ChannelEvent) => void, status?: (live: boolean) => void): void;
  /**
   * Says something to the others (never back to you). The server may refuse it for going over its rate (live.ts
   * RateLimited: sent again later, never dropped). `key` (live.ts paced): what's still waiting to go with the same key
   * is replaced by this (latest wins). `to`: the topic it's said on, if not the table's (one person's id, or GM_TOPIC).
   */
  send(event: string, payload: Record<string, unknown>, key?: string, to?: string): Promise<void>;
  leave(): void;
}

/** One of your own files: its name, its size, and how long it's been there (seconds). */
export type OwnFileRow = { name: string; size: number; age: number };

/** What the table asks; and (StorageServer) what the account's cloud storage is asked, by Ballad's Storage page. */
export interface TableServer extends StorageServer, ProjectCloud {
  /** Who's asking (the signed-in account's id). */
  readonly me: string;
  /** The tables you've joined (let in, or waiting). */
  spaces(): Promise<SpaceRow[]>;
  createSpace(id: string, key: Bytes, hello: Bytes | null): Promise<'ok' | 'exists'>;
  deleteSpace(id: string): Promise<boolean>;
  /** Your own copies of a table's keys. */
  keys(space: string): Promise<KeyRow[]>;
  members(space: string): Promise<MemberRow[]>;
  createInvite(invite: { id: string; space: string; hash: string; card: Bytes; days: number | null; uses: number | null }): Promise<'ok'>;
  deleteInvite(id: string): Promise<boolean>;
  /** How many invites a table has that still work (its GM's). */
  invites(space: string): Promise<{ id: string; uses: number }[]>;
  peekInvite(token: string): Promise<InvitePeek | null>;
  acceptInvite(token: string): Promise<{ space: string; invite: string; mine: Standing }>;
  sayHello(space: string, hello: Bytes): Promise<void>;
  /**
   * `term`: the referee's (phase 6); another computer took the table over since: 'referee_changed'. The GM's, or (0040) a
   * Co-GM's whose computer runs the table (theirs is the term).
   */
  admit(space: string, user: string, epoch: number, sealed: Bytes, term?: number): Promise<'ok' | 'key_changed' | 'referee_changed'>;
  /** The GM takes a player out, or a player leaves; (0040) a Co-GM whose computer runs the table takes out a player who isn't a Co-GM, if the GM allowed it (`setCoGmRemoves`). */
  removeMember(space: string, user: string): Promise<boolean>;
  /** The GM says whether Co-GMs may take a player off the table (0040 set_cogm_removes; Table Settings' Co-GMs Can Remove Players). */
  setCoGmRemoves(space: string, on: boolean): Promise<void>;
  rotateKey(space: string, from: number, keys: { user: string; sealed: Bytes }[], term?: number): Promise<'ok' | 'key_changed' | 'people_changed' | 'referee_changed'>;
  /**
   * What the GM's computer publishes, with (phase 6) the referee's term and what it keeps (`state`, sealed), written
   * together: a computer that isn't the referee any more writes nothing (`refereeChanged`: the term now). `quiet`
   * (phase 10): the server tells nobody that something was written (its `records` notice), because everything in it
   * also goes live from the computer that wrote it.
   */
  putRecords(space: string, epoch: number, records: RecordPut[], term?: number, state?: Bytes, quiet?: boolean): Promise<{ written: Record<string, number>; refused: string[] } | { keyChanged: number } | { refereeChanged: number }>;
  /** Which computer runs the table (the GM's and Co-GMs' to ask), or null: none has yet. */
  referee(space: string): Promise<RefereeRow | null>;
  /** This computer (the GM's, or a Co-GM's) runs the table from now on (the other becomes read-only): its term. */
  takeTable(space: string, computer: string): Promise<number>;
  /** The GM names a player let in Co-GM, or not (0038 set_cogm): false, they aren't a player let in. */
  setCoGm(space: string, user: string, on: boolean): Promise<boolean>;
  pullRecords(space: string, cursor: unknown): Promise<{ records: RecordRow[]; cursor: unknown }>;
  /**
   * A sealed file, written once (its name says what's in it: 'exists', it's there already). 'full': the table, or its
   * GM's cloud storage, has no room for it (0052 add_file). The GM's, a Co-GM's (0040: within
   * the same room, the GM's), and (phase 6) a
   * player's in their own folder at the table (`at.audience` their own id), for the GM's computer: a brought
   * character's portrait, an intent too big to go live; within the table's room, and a player's.
   */
  putFile(space: string, at: FileAt, sealed: Bytes): Promise<'ok' | 'exists' | 'full'>;
  /** A sealed file, for whoever may read it (the table's: everyone let in; a player's: theirs and the GM's). Null: it isn't there. */
  getFile(space: string, at: FileAt): Promise<Bytes | null>;
  /** The GM's, any of the table's; a player's, those in their own folder; (0047) a Co-GM's whose computer runs the table, any of the table's. */
  deleteFiles(space: string, files: FileAt[]): Promise<void>;
  /**
   * Whether you may delete any of a table's files now: its GM, or (0047) a Co-GM whose computer runs the table. False
   * too when the database hasn't 0047 (a Co-GM's computer then deletes nothing but its own, as before).
   */
  deletesFiles(space: string): Promise<boolean>;
  /** Every file at a table, and its size (the GM's, and a Co-GM's to ask). */
  files(space: string): Promise<FileRow[]>;
  /** The table's room (the GM's, and a Co-GM's to ask). */
  room(space: string): Promise<FileRoom>;
  /**
   * Your own records (phase 5), each written only if `base` is the version there (0: none): which were written (their
   * new versions), and which were refused (another of your computers wrote it first: pull, then try again).
   */
  pushOwn(records: OwnPut[]): Promise<{ written: Record<string, number>; refused: string[] }>;
  /** Your own records changed since `cursor` (null: from the start), in the order they were written. */
  pullOwn(cursor: unknown): Promise<{ records: OwnRow[]; cursor: unknown }>;
  /** One of your own sealed files (a portrait, a character's map): written once ('exists': there already); 'full': no room left in your storage. */
  putOwnFile(name: string, sealed: Bytes): Promise<'ok' | 'exists' | 'full'>;
  /** One of your own sealed files, or null: it isn't there. */
  getOwnFile(name: string): Promise<Bytes | null>;
  /** Your own files gone for good, at once (what Ballad tidies: a picture replaced). */
  deleteOwnFiles(names: string[]): Promise<void>;
  /** Your own files into your cloud trash (what a person deleted), each with a sealed note of what it was (4 KB at most). */
  trashOwnFiles(files: { name: string; note: Bytes }[]): Promise<void>;
  /** One of your own files is back in place: out of the trash ('gone': too late, it was deleted). */
  ownFileRestored(id: string): Promise<'kept' | 'gone'>;
  /** One of Ballad's files in your trash, to save a copy of, or null: it isn't there. */
  trashedFile(id: string): Promise<Bytes | null>;
  /** Your own files (not the trash). */
  ownFiles(): Promise<OwnFileRow[]>;
  /** The server's clock now (ms since 1970): everyone's music starts by it (0038 server_time). */
  time(): Promise<number>;
  /** A table's channel, as this computer listens to it (`hears`: which topics besides the table's own). */
  channel(space: string, hears?: Hears): TableChannel;
}

/**
 * The server's time minus this computer's (ms), measured a few times as a clock over a network is: the answer
 * taken to be from halfway through the ask, the quickest ask counting. Added to this computer's clock, it's the
 * server's: when a track started is said by it, so every computer at the table hears the same moment.
 */
export async function measureClock(server: Pick<TableServer, 'time'>, tries = 3): Promise<number> {
  let best: { rtt: number; offset: number } | null = null;
  for (let i = 0; i < tries; i++) {
    const asked = Date.now();
    const at = await server.time();
    const back = Date.now();
    if (!Number.isFinite(at)) continue;
    const rtt = back - asked;
    if (!best || rtt < best.rtt) best = { rtt, offset: Math.round(at - (asked + back) / 2) };
  }
  if (!best) throw new CloudError('other', 'The server didn’t say what time it is.');
  return best.offset;
}

/** The most records one putRecords() takes (0038: max_batch). */
export const BATCH_MOST = 500;
