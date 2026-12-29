/**
 * host.ts — the GM's computer with a campaign online (docs/shared-table.md,
 * phase 2): it makes the campaign's table (its space and key), lets in the
 * players who come with an invite, signs who's at the table, and publishes
 * what the referee says each audience may see, as sealed, versioned records
 * and live on the table's channel. No Electron in it (main/table/online.ts
 * runs it), so the tests run it on a cloud in memory (fakeServer.ts).
 *
 *   start() / connect()   the table made (once), then joined: keys, who's there, what's published so far
 *   invite()              an invite link (its secret kept here, to read the hellos of those who come with it)
 *   changed()             the campaign changed here: published a moment later (what changed, to whom it may go)
 *   upkeep()              who's at the table: newcomers let in (their hello shows an invite of ours), players the
 *                         GM took out of the campaign taken off the table, and the table given a new key
 *   beat()                "the GM is here", every few seconds while this runs (with whether Play is open on it)
 *   intents (phase 3)     a player's intents, live: opened with their own key, signed by them (their hello's key, as
 *                         the roster has it), counted, taken in the order they made them (asked again for, by their
 *                         computer, if one's missing), judged by the referee here (referee.ts judgeOnline: Table
 *                         Settings as the campaign has them, an attack's hits worked out against armor classes only
 *                         this computer has), applied to the campaign, and answered (a verdict: what was taken, and
 *                         the truth for what wasn't, as that player may see it)
 *   ordering              what goes live to an audience is numbered (`s`), and the last of it kept a while: a player
 *                         who missed some asks (`ask`) and is sent it again
 *   presence              who's at the table: each player's computer says so, signed, every few seconds
 *   clock                 the server's time, measured as this connects: when a track started, everyone hears the same moment
 *   files (phase 4)       the maps, pictures and tracks each audience's view refers to (files.ts HostFiles): a manifest
 *                         for each, published with the view; the file itself sealed and uploaded once, unless every
 *                         copy of Ballad has it (the Library's); what no view refers to any more deleted after a while
 *   hardening (phase 6)   the intents taken are kept, per player's computer, with the table's state (here, and sealed
 *                         on the server with what's published), so one taken isn't taken again after this computer
 *                         starts again, or another of the GM's takes over; a verdict says only what's kept so. One of
 *                         the GM's computers runs the table at a time (the referee: the one that opened Play on it
 *                         last); the server takes writes only from it (its term), and the other waits, read-only, with
 *                         Take Over. Presence by computer: a player on two is one person, gone when both are. A
 *                         player's own pictures (a brought character's portrait) come sealed from their computer, are
 *                         taken into the GM's vault, and go to the table as any of the GM's files. A live message
 *                         bigger than the channel takes goes in pieces (live.ts framed); one too big even so, by records.
 *
 *   a Co-GM runs it       a Co-GM's computer running the table does what the table needs to go on: lets in a newcomer
 *                         whose hello shows one of the GM's invites (their key sealed from the Co-GM, with the GM's grant:
 *                         roster.ts), signs who's at the table as a Co-GM (players take it by the chain from the GM's
 *                         signature), gives the table a new key when it must change, takes a player off it if the GM's
 *                         Table Settings say Co-GMs may, and puts the files a view needs at the table (in the GM's room).
 *                         The GM's computer, back, checks each person a Co-GM let in (their hello against its invites)
 *                         and signs the list itself again. What the GM or a Co-GM changes comes to the computer that
 *                         runs the table as an intent, judged with their rights (referee.ts judgeReferee). The GM's own
 *                         change that this computer applied but hadn't written when it lost the table is kept aside,
 *                         and sent to the one that runs it now.
 *
 *   the gaps (phase 9)    a Co-GM deletes what a session puts on the table and what a Co-GM made there (`made`,
 *                         referee.ts coGmDeletes), never the GM's prep. The GM's files no player's view shows go to
 *                         the table for the Co-GMs (refereeFiles: sealed, in a Co-GM's own folder, where they are in
 *                         the referee's records), and a Co-GM's computer fetches one when it needs it (fetchRef); the
 *                         tracks the campaign plays go with its records (campaign). A kept-aside change too big to go
 *                         live goes as a sealed file (asideFile). The GM's lists say when they were signed, and are
 *                         signed again while this computer is about, so a Co-GM's grant doesn't run out (roster.ts
 *                         GRANT_FOR); an invite names the newest list published (Card.floor).
 *
 *   a lighter table       (phase 10) what's for one person goes on that person's topic (a verdict, a view of their
 *                         own), and this computer listens for the players on the referees' topic (server.ts), so a
 *                         message is heard only by the computers that can open it. A write whose records all go live
 *                         from here tells the server to say nothing (`quiet`); one that doesn't, the server tells of
 *                         as before. A computer waiting follows the table's records when it hears the table's computer
 *                         (its "here", a view), not the server's notice. Token, mark and template positions are
 *                         published a little later than the rest (CAPS.coalesce), so several go as one.
 *
 * What each audience is sent is the referee's (referee.ts onlineView): the table's view, which every player
 * reads, and each player's own (their whispers, their macros), sealed with a key only they and the GM have.
 * Nothing else of the campaign leaves this computer, sealed or not.
 */
import { randomUUID } from 'node:crypto';
import type { TableChange } from '../../../shared/ipc';
import { fromBase64, keyPrint, latestEpoch, linkToken, newSecret, newSpaceKey, openHello, helloShows, recordId, sealFromOwner, sealHello, toBase64, tokenHash, type Account, type Bytes, type SpaceKeys } from '../../../shared/cloud/seal';
import { ASIDE_BIG_NOTE, inviteLink, REFUSED_NOTE, STALE_NOTE, TABLE_FULL_NOTE, type OnlineCampaign, type OnlinePerson } from '../../../shared/table/online';
import { coGmsRemove } from '../../../shared/table/settings';
import { tableMessage } from '../../../shared/table/protocol';
import type { TablePerson } from '../../../shared/table/online';
import { isTableMessage, type TableIntent } from '../../../shared/table/protocol';
import { judgeOnline, judgeReferee, leftCampaign, leftSheet, onlineView, renamed, TABLE_AUDIENCE } from '../referee';
import { applyChanges, type VaultFile } from '../transport';
import { GRANT_FOR, GRANT_RENEW, grantFresh, grantHolds, notBefore, openRoster, rosterPrint, sealRoster, type GmPlace, type Grant, type Roster, type RosterEntry } from './roster';
import { fileKey, fileName, linkKeys, newPlayerKey, newRefereeKey, openFile, openKeys, openLiveFrame, openSigned, sealCard, sealFile, sealKeyFromCoGm, sealLiveFrame, sealOwn, sealPlayerKey, sealRefereeKey, sealRefereeRow, sealRefereeState, sealSigned } from './sealing';
import { BATCH_MOST, CloudError, GM_TOPIC, measureClock, REFEREE_AUDIENCE, type RecordPut, type TableChannel, type TableServer } from './server';
import { committed, partKey, partsOf, readLedger, type HeldRow, type PartRef, type PartRow, type PlayRow } from './ledger';
import { campaignRecords } from './own';
import { CAPS, Counts, fitsLive, FRAME_MOST, framed, FRESH, GONE_WAIT, IDLE_AWAY_AFTER, IDLE_EVERY, IDLE_GRACE, isLiveFrame, paced, PLAYER_AWAY_AFTER, RECENT_MOST, ROLL, Roll } from './live';
import { bytesFit, FILE_MOST, manifestHolds, mediaIn, mediaKind, type Manifest, type MediaKind, type TableRoom } from '../../../shared/table/media';
import { HostFiles, sha, type HostFilesState } from './files';
import { STALE_AFTER } from './guest';

/** What the GM's computer keeps of a campaign online (in the keychain: main/table/online.ts). */
export type HostState = {
  space: string;
  worldId: string;
  /** Invite links made here: their secrets, by invite id. */
  invites: Record<string, string>;
  /**
   * The players let in: their public keys as their hello gave them, their name, their own key (base64), and when (phase
   * 6: so a campaign that hasn't caught up with it doesn't take them out); whether the GM named them Co-GM.
   */
  people: Record<string, { key: string; sign: string; name: string; own: string; at?: number; cogm?: boolean; /** Let in by a Co-GM's computer (theirs the id), and not yet looked at by the GM's own. */ by?: string }>;
  /** The key the referee's records' ids are worked out with (base64; made once by the GM's computer, kept with the state). */
  ids?: string;
  /** The last whole write of the referee's records (ledger.ts `played`). */
  played?: number;
  /** The table's files (phase 4): what's known of the GM's, and what's been unused since when. */
  files?: HostFilesState;
  /**
   * The intents taken from each player's computer (by `<player> <stream>`): the last number, and when (this computer's
   * clock). Kept here and in the referee's state on the server (phase 6), so an intent taken isn't taken again when
   * it's sent again after this computer started again, or after another of the GM's took the table over.
   */
  taken?: Record<string, { q: number; at: number }>;
  /** This computer's own id (phase 6: which of the GM's computers runs the table), and its term when it last did. Never shared. */
  computer?: string;
  term?: number;
  /** Whether Co-GMs may take a player off the table, as the server was last told (Table Settings' Co-GMs Can Remove Players). */
  removes?: boolean;
  /**
   * The campaign's records a Co-GM made at the table (`<collection>/<id>`, the last MADE_MOST): what a Co-GM may delete
   * again besides what a session puts on the table (referee.ts coGmDeletes). With the referee's state, so whichever
   * computer runs the table knows.
   */
  made?: string[];
  /** The Co-GM in whose folder at the table the referee's files go (files no player's view shows, for the Co-GMs): RefFile. */
  holder?: string;
  /**
   * The GM's own changes this computer applied but hadn't written when it lost the table (kept aside), as intents for
   * the computer that runs it now: this computer's stream, the last number given, and those not yet taken. Never shared.
   * One too big to go live went as a sealed file (`big`: where, for whom, its key); one that can't go at all was said (`told`).
   */
  stream?: string;
  q?: number;
  outbox?: Aside[];
  /** Invite links the GM replaced (their ids, the newest REVOKED_MOST): no computer of the GM's, nor a Co-GM's, lets anybody in by one. */
  revoked?: string[];
  /**
   * A Co-GM was named no longer while invite links made before it still work (phase 11): the GM is offered Replace
   * Invite Links, until they take it or say no (OLD_LINKS_NOTE says why).
   */
  oldLinks?: true;
};
/**
 * What the computers that may run the table are told of a file of the campaign's that the table's view doesn't show (an
 * unrevealed map, a track not played yet, a hidden creature's picture): a manifest as a player gets one (media.ts),
 * and whose folder at the table its sealed object is in (`a`: a Co-GM's own, which only they, the GM and the Co-GMs
 * read; or a player's, for a file only their view shows). Kept as a row of the referee's records (`media/<name>`),
 * sealed with the referee key, so its key reaches nobody else, and nobody named Co-GM no longer once the key's changed.
 */
type RefFile = Manifest & { a?: string };
/** The rows of the referee's records that say where a file is (not a record of the campaign's). */
const REF_FILE = 'media/';
/** How much of the table's room (and the GM's) the referee's files leave free, for what the players are shown. */
export const REFEREE_SPARE = 0.25;
/** The tracks a campaign's records play (a scene's or an encounter's music, ambience and sounds: every `trackId` in them). */
function trackIds(records: Iterable<unknown>): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 40 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    for (const [k, x] of Object.entries(v)) {
      if (k === 'trackId' && typeof x === 'string' && /^[\w-]{1,64}$/.test(x)) out.add(x);
      else walk(x, depth + 1);
    }
  };
  for (const r of records) walk(r, 0);
  return out;
}
/** A track of the GM's music (a row of the referee's records: `music/<id>`). */
const TRACK = 'music/';
/** One of the GM's own changes kept aside (HostState.outbox). */
type Aside = { q: number; changes: TableChange[]; made: number; big?: AsideFile; told?: true };
/**
 * A kept-aside change too big to go live, as a sealed file for the computer that runs the table (`to`: who runs it): the
 * GM's other computer reads it from the GM's own files (the account's, which no one else reads); a Co-GM's, from that
 * Co-GM's own folder at the table (theirs, the GM's and the Co-GMs' to read: never a player's).
 */
type AsideFile = PlayerFile & { to: string };

/** What of a HostState goes to the GM's other computers with the referee's state (not which computer this is). */
type Shared = Omit<HostState, 'computer' | 'term' | 'stream' | 'q' | 'outbox' | 'oldLinks'>;

export type HostDeps = {
  server: TableServer;
  account: Account;
  /** The GM's name, as the players see it. */
  name: string;
  /** The GM's local account (whose vault the campaign's in): online it goes by their Monospace account. */
  local: string;
  /** The GM's vault as it is now (read once: changed() keeps it up to date). */
  vault(): VaultFile | null;
  /** Changes into the GM's own vault (its main window saves them): a player let in, or gone. */
  mine(changes: TableChange[]): void;
  /** What's kept, written whenever it changes. */
  keep(state: HostState | null): void;
  /** Something the GM's windows show changed (who's at the table). */
  told?(): void;
  /** A player's changes, taken: on to the GM's Play window, if it shows the campaign. */
  show?(changes: TableChange[]): void;
  /** Whether the GM's Play window is open on the campaign (they're watching the table). */
  watching?(): boolean;
  /**
   * The GM's files (phase 4): one of them by name (a picture in their maps folder, a track in their music folder), and
   * the Library's bundled files by a hash of their bytes. Without it, no file goes to the table.
   */
  media?: {
    read(kind: MediaKind, name: string): Promise<Uint8Array | null>;
    library?(): Promise<Map<string, string>>;
    /** Whether the GM has a file of that name, and one put beside their vault (phase 6: a player's portrait, taken). */
    has?(kind: MediaKind, name: string): Promise<boolean>;
    write?(kind: MediaKind, name: string, bytes: Uint8Array): Promise<void>;
    /** A file's catalog address, if it came from one every copy of Ballad can fetch from (phase 6: Dyson Logos's maps). */
    catalog?(name: string): Promise<string | null>;
    /** A file from its catalog address (a Co-GM's computer: a map of the GM's that no view has shown, named by its address). */
    fetch?(url: string): Promise<Uint8Array | null>;
  };
  now?(): number;
  /**
   * A Co-GM's computer (the shared table's issue 2): the GM it runs the table for (their id, name and public keys, as
   * the invite's card has them). Its own account is the Co-GM's; it signs as them, which players take because the GM's
   * roster names them Co-GM. Without it, this is one of the GM's own computers.
   */
  gm?: { user: string; name: string; key: string; sign: string };
  /** Whether this computer takes the table over by itself when the computer running it goes quiet (Table Settings). */
  takeOverQuiet?(): boolean;
  /** How long the table's computer may be quiet before this one takes over (the tests' shorter one; else live.ts CAPS). */
  quietAfter?: number;
  /** A player's computer beside this one (a Co-GM's own): what goes live to it, handed over here (the channel never echoes). */
  loop?: { toGuest(event: string, audience: string, session: string, data: Record<string, unknown>): void };
  /** The campaign as the table has it, taken in (taking over, or the table's last write after this one lost it). */
  restored?(): void;
  /** Something to say to whoever sits at this computer (a change of theirs the table didn't take). */
  note?(text: string): void;
};

/** What a player's computer sends live: an intent (`m`), numbered (`q`) in its stream (`st`), with the first it's still waiting on (`low`), and the files it refers to that are the player's own (their keys). */
type Sent_ = { m: TableIntent; q: number; st: string; low: number; at: number; files: Record<string, PlayerFile> };
/** A file a player's computer put at the table for the GM's (phase 6): its object there, its key, its hash and size. */
type PlayerFile = { o: string; k: string; h: string; n: number };
const isPlayerFile = (x: unknown): x is PlayerFile => {
  const f = x as Partial<PlayerFile> | null;
  return typeof f === 'object' && f !== null && typeof f.o === 'string' && /^[0-9a-f]{32}$/.test(f.o) && typeof f.k === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(f.k) && typeof f.h === 'string' && /^[\w-]{43}$/.test(f.h) && Number.isSafeInteger(f.n) && f.n! > 0 && f.n! <= FILE_MOST;
};
/**
 * How long the numbers of a player's computer's stream are kept after it was last heard: a computer never sends an
 * intent again once it's older than STALE_AFTER (by its clock), and clocks may be FRESH apart; so after this, nothing
 * taken could come again.
 */
export const TAKEN_KEPT = STALE_AFTER + 2 * FRESH;
/** The biggest intent that goes as a file (phase 6: too big to go live even in pieces). */
export const BIG_INTENT_MOST = 16 * 1024 * 1024;
/** The most of the GM's own changes kept aside that go as one intent (more: cut into several, each taken in its turn). */
export const ASIDE_MOST = 8 * 1024 * 1024;
/** How many of one player's intents wait for one that's missing, and how many verdicts are remembered to answer again. */
const WAITING_MOST = 100;
/** How many records made by a Co-GM at the table are remembered as theirs to delete (the newest). */
const MADE_MOST = 2000;
const VERDICTS_KEPT = 50;
/** How many replaced invite links are remembered as replaced. */
const REVOKED_MOST = 500;
/** How many of one player's computers' streams are remembered at once (each start of Ballad is a new one). */
const STREAMS_MOST = 8;
/**
 * What one player may send in a while: above what two computers of theirs send at their fastest (live.ts paced: each
 * CAPS.burst + CAPS.perSecond a second, 140 in the window).
 */
const PLAYER_WINDOW = CAPS.window;
const PLAYER_IN_WINDOW = CAPS.inWindow;
/** How often a write is tried again while the table's records are full (not every 2 s: nothing changes until the GM deletes something). */
const FULL_RETRY = 30_000;
/** How long after a change it's published: at once, nearly; positions alone (a token, a mark, a template moved) wait CAPS.coalesce. */
const PUBLISH_AFTER = 120;
/** What's moved again and again: published as where it is now (guest.ts sends the same so). */
const POSITIONS = new Set(['tokens', 'marks', 'templates']);
const positionsOnly = (changes: { collection: string; record: unknown }[]) => changes.length > 0 && changes.every((c) => POSITIONS.has(c.collection) && c.record !== null);

/** A record published, by audience and key (`<collection>/<id>`, or one of the GM's words: ROSTER, PLAYER_KEY). */
type Sent = { rid: string; version: number; json: string };
const ROSTER = '\u0000roster';
const PLAYER_KEY = '\u0000key';
export const HERE_EVERY = 10_000;
/** A computer that just joined an idle table is answered with "here" at most this often. */
const HI_GAP = 5000;
/** The look at whether the table's computer is quiet comes every second: not for this long, this computer slept. */
const SLEPT = 15_000;
/** One of a player's computers, as it last said it's at the table: when, whether its Play window is on it, and whether it said so as one that says it rarely (`idle`: live.ts IDLE_EVERY). */
type Seen = { at: number; watching: boolean; idle?: boolean };
/** How long after it was last heard a player's computer still counts as at the table. */
const awayAfter = (p: Seen) => (p.idle ? IDLE_AWAY_AFTER : PLAYER_AWAY_AFTER);
/** How often what's kept aside is sent again until the computer that runs the table answers. */
const ASIDE_EVERY = 3000;

const keyOf = (c: { collection: string; id: string }) => `${c.collection}/${c.id}`;
/** Something to write with what's published: a record of an audience's, or the referee's own (a play row, a key's copy). */
type Put = RecordPut & { key: string; json: string; /** (The GM's own list of who's at the table: which one.) */ listed?: GmPlace; change?: TableChange; row?: Omit<HeldRow, 'rid' | 'version'>; part?: { key: string; g: number; empty: boolean }; copy?: { u: string; e: number } };
/** The most one putRecords() carries, sealed (a write bigger than this goes in several calls). */
const BATCH_BYTES = 8 * 1024 * 1024;
/** The most a referee's row may be, sealed (0038 records: 2 MB). */
const ROW_MOST = 2 * 1024 * 1024 - 1024;

/**
 * What this computer keeps, with what the computer that ran the table before kept (phase 6): the intents taken (the
 * higher number of each stream: numbers only go up), the players let in and the invites (both: who's at the table is
 * then looked at again with the server, upkeep), and what's known of the files.
 */
function mergeShared(mine: HostState, theirs: Partial<Shared>): HostState {
  const taken = { ...(mine.taken ?? {}) };
  for (const [stream, t] of Object.entries(theirs.taken ?? {})) {
    if (!t || !Number.isSafeInteger(t.q) || typeof t.at !== 'number') continue;
    const was = taken[stream];
    if (!was || was.q < t.q) taken[stream] = { q: t.q, at: Math.max(t.at, was?.at ?? 0) };
  }
  const files = theirs.files && typeof theirs.files === 'object' ? { known: { ...(theirs.files.known ?? {}), ...(mine.files?.known ?? {}) }, unused: { ...(theirs.files.unused ?? {}), ...(mine.files?.unused ?? {}) } } : mine.files;
  // (Invite links the GM replaced, on whichever computer: they let nobody in from any of them.)
  const revoked = [...new Set([...(mine.revoked ?? []), ...(Array.isArray(theirs.revoked) ? theirs.revoked.filter((x) => typeof x === 'string') : [])])].slice(-REVOKED_MOST);
  const gone = new Set(revoked);
  return {
    ...mine,
    invites: Object.fromEntries(Object.entries({ ...(typeof theirs.invites === 'object' ? theirs.invites : {}), ...mine.invites }).filter(([id]) => !gone.has(id))),
    ...(revoked.length ? { revoked } : {}),
    // (Who was let in, with their keys, as the last computer to run the table had them: it's the newer.)
    people: { ...mine.people, ...(typeof theirs.people === 'object' ? theirs.people : {}) },
    ...(files ? { files } : {}),
    // (What a Co-GM made at the table, as the last computer to run it knew.)
    ...(Array.isArray(theirs.made) ? { made: theirs.made.filter((k) => typeof k === 'string').slice(-MADE_MOST) } : {}),
    // (In whose folder the Co-GMs' files are: the same on every computer of the GM's, so they're put there once.)
    ...(typeof theirs.holder === 'string' && !mine.holder ? { holder: theirs.holder } : {}),
    taken,
  };
}

export class TableHost {
  private keys: SpaceKeys = new Map();
  private records: VaultFile | null = null;
  private readonly sent = new Map<string, Map<string, Sent>>();
  private roster: Roster | null = null;
  private channel: TableChannel | null = null;
  private readonly session = randomUUID();
  private count = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private beating: ReturnType<typeof setInterval> | null = null;
  /** One thing at a time: publishing, letting people in, a new key. */
  private line: Promise<unknown> = Promise.resolve();
  private closed = false;
  /** Waiting newcomers, by id: their name from their hello, when it opened. */
  private waiting = new Map<string, string>();
  private inviteCount = 0;
  /** What went live to each audience: numbered in order (`s`), the last of it kept to send again. */
  private readonly seq = new Map<string, number>();
  private readonly recent = new Map<string, { s: number; event: string; data: Record<string, unknown> }[]>();
  /** Each player's computers' intents taken so far (by `<player> <stream>`: the last number), those waiting for one that's missing, and the verdicts sent. */
  private readonly taken = new Map<string, { st: string; q: number }>();
  private readonly held = new Map<string, Map<number, Sent_>>();
  private readonly verdicts = new Map<string, Map<number, TableChange[]>>();
  /** The counts taken from each player's session (each once), and when each player last sent (rate). */
  private readonly counts = new Counts();
  private readonly times = new Map<string, number[]>();
  /** Who's at the table: when each of each player's computers (by its session) last said so (this computer's clock), and whether its Play window is open on it. */
  private readonly presence = new Map<string, Map<string, Seen>>();
  /** Whether this computer runs the table now (phase 6), or waits while another of the GM's does; its term. */
  private role: 'referee' | 'standby' = 'standby';
  private term = 0;
  /** Verdicts owed, by stream: who, and which intents' corrections go with it (sent once what's taken is kept on the server). */
  private readonly owedVerdicts = new Map<string, { user: string; qs: Set<number> }>();
  /** The intents taken as the server has them (the last that went with what's published, by stream). */
  private readonly durable = new Map<string, number>();
  /** What's taken has changed since the server last had it. */
  private stateDirty = false;
  /** The players this computer has seen in its campaign since it began running the table (phase 6). */
  private readonly seenIn = new Set<string>();
  /** The server's time minus this computer's (ms), as measured when connecting. */
  offset = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  /** The table's files (phase 4), if this computer gives them. */
  readonly files: HostFiles | null;
  /** The manifests last published, by audience (what tidy() goes by). */
  private manifests = new Map<string, Map<string, unknown>>();
  /** The referee keys this computer has (by number), and the newest's. */
  private rks = new Map<number, Bytes>();
  private re = 0;
  /** The referee's play rows as the server has them (by key: online ids), its key copies (by whose), and the last whole write. */
  private rows = new Map<string, HeldRow>();
  /** The ledger as last read whole (a computer waiting reads only what's new on top of it). */
  private ledgerRead: Awaited<ReturnType<typeof readLedger>> = null;
  private copies = new Map<string, { rid: string; version: number; e: number }>();
  /** Big records' parts as the server has them (ledger.ts): where each is, the write it went with, and whether it's been tidied away. */
  private parts = new Map<string, { rid: string; version: number; g: number; empty: boolean }>();
  /** The GM's grants for the Co-GMs (roster.ts), from the newest of the GM's own lists this computer has seen: a Co-GM's computer shows its own. */
  private grants: Record<string, Grant> = {};
  private grantsAt: GmPlace | null = null;
  /** The newest of the GM's own lists that's published (what an invite made now names as its floor: sealing.ts Card.floor). */
  private listed: GmPlace | null = null;
  /** The GM's own changes applied here and not yet written (what's kept aside if this computer loses the table): the last word on each record, and when it was made (a count). */
  private readonly unwritten = new Map<string, { change: TableChange; n: number }>();
  private made = 0;
  /** The referee key is made again (a Co-GM no longer one): every row sealed again with it. */
  private rekey = false;
  /** When a computer running the table was last heard (this computer's clock), and the timer that looks. */
  private heard = 0;
  private quietTimer: ReturnType<typeof setInterval> | null = null;

  private constructor(
    private readonly deps: HostDeps,
    public state: HostState,
  ) {
    const media = deps.media;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const host = this;
    this.files = media
      ? new HostFiles({
          server: deps.server,
          account: deps.account,
          space: () => this.space,
          // (A Co-GM's computer: a file of the GM's it hasn't, from where the referee's records say it is.)
          read: async (kind, name) => (await media.read(kind, name)) ?? (deps.gm ? await this.fetchRef(name).catch(() => null) : null),
          spare: (audience) => (audience !== 'table' && audience === this.state.holder ? REFEREE_SPARE : 0),
          library: media.library ? () => media.library!() : undefined,
          catalog: media.catalog ? (name) => media.catalog!(name) : undefined,
          get state() {
            return (host.state.files ??= { known: {}, unused: {} });
          },
          keep: () => this.deps.keep(this.state),
          ready: () => this.soon(),
          label: (name) => this.label(name),
          now: () => this.now(),
        })
      : null;
  }

  get space() {
    return this.state.space;
  }
  get worldId() {
    return this.state.worldId;
  }
  /** The GM, as the table knows them (their Monospace id): this account, unless this is a Co-GM's computer. */
  private get me() {
    return this.deps.gm?.user ?? this.deps.account.userId;
  }
  /** Whether this is one of the GM's own computers (not a Co-GM's). */
  get gmsOwn(): boolean {
    return !this.deps.gm;
  }
  private gmSign = (): Bytes => (this.deps.gm ? fromBase64(this.deps.gm.sign)! : this.deps.account.signPublic);
  private gmPublic = (): Bytes | null => (this.deps.gm ? fromBase64(this.deps.gm.key)! : null);
  /** Who may sign what the table publishes: the GM, and each Co-GM the GM named. */
  signers(): Bytes[] {
    return [this.gmSign(), ...Object.values(this.state.people).flatMap((p) => (p.cogm ? [fromBase64(p.sign)!] : []))];
  }
  private async openAny(sealed: Uint8Array, keys: SpaceKeys, place: { space: string; id: string; epoch: number }, audience: string): Promise<unknown> {
    for (const sign of this.signers()) {
      const said = await openSigned(sealed, keys, place, audience, sign);
      if (said !== undefined) return said;
    }
    return undefined;
  }

  /** Puts a campaign online: its table made, with its first key (your own copy) and your hello. */
  static async start(deps: HostDeps, worldId: string): Promise<TableHost> {
    const space = randomUUID();
    const key = newSpaceKey();
    const keys = new Map([[1, key]]);
    if ((await deps.server.createSpace(space, await sealOwn(deps.account, key, space, 1), await sealHello(deps.account, deps.name, keys, space))) !== 'ok') throw new Error('That table is there already.');
    const state: HostState = { space, worldId, invites: {}, people: {}, ids: toBase64(newRefereeKey()) };
    deps.keep(state);
    const host = new TableHost(deps, state);
    await host.connect();
    return host;
  }

  /** A campaign online from before (what this computer kept). */
  static async resume(deps: HostDeps, state: HostState): Promise<TableHost> {
    const host = new TableHost(deps, state);
    await host.connect();
    return host;
  }

  private inLine<T>(work: () => Promise<T>): Promise<T> {
    const next = this.line.then(work, work);
    this.line = next.catch(() => {});
    return next;
  }

  /**
   * Joins the table: its keys, what was published before (so only what's changed is written again), which of the GM's
   * computers runs it (this one, unless another does: then this one waits, read-only, until it takes over), who's
   * there; then publishes.
   */
  async connect(): Promise<void> {
    this.records = this.deps.vault();
    if (!this.state.computer) {
      this.state = { ...this.state, computer: randomUUID() };
      this.deps.keep(this.state);
    }
    // (A connection that drops now and then: tried again a few times before giving up, phase 6.)
    for (let i = 0; ; i++) {
      try {
        await this.inLine(async () => {
          await this.loadKeys();
          await this.readBack();
          await this.claim(false);
        });
        break;
      } catch (e) {
        if (!(e instanceof CloudError) || e.why !== 'offline' || i >= 4 || this.closed) throw e;
        await new Promise((r) => setTimeout(r, 500 * (i + 1)));
      }
    }
    this.listen();
    void this.measure();
    if (this.gmsOwn && this.role === 'referee') void this.takePublished();
    await this.upkeep().catch(() => {});
    await this.publish().catch(() => this.later());
    this.beat();
    this.beating = setInterval(() => this.tick(), HERE_EVERY);
    this.beating.unref?.();
    // (Waiting: if the computer running the table goes quiet, this one may take over by itself.)
    this.heard = this.now();
    this.quietTimer = setInterval(() => void this.quiet(), 1000);
    this.quietTimer.unref?.();
  }

  /**
   * The computer running the table hasn't been heard from for a while (CAPS.quiet; a Co-GM's waits CAPS.coGmQuiet, so
   * the GM's own goes first): this one takes over, if Table Settings say it may. The GM's own computer, waiting while a
   * Co-GM's runs the table, takes it back the same way (on, unless the GM turned it off); by hand, Take Over.
   */
  private async quiet() {
    // (What's kept aside for the computer that runs the table, not answered yet: again every few seconds.)
    if (!this.closed && this.role !== 'referee' && this.state.outbox?.length && this.now() - this.asideAt >= ASIDE_EVERY) void this.sendAside();
    // (This computer slept, or was too busy to look for a while: the table's computer wasn't quiet, this one wasn't
    // listening. Its wait starts again.)
    const real = Date.now();
    if (real - this.looked > SLEPT) this.heard = this.now();
    this.looked = real;
    if (this.closed || this.role === 'referee' || this.taking || !(this.deps.takeOverQuiet?.() ?? false)) return;
    // (A Co-GM's computer whose grant from the GM has run out: nobody would take what it signs. It waits for the GM's.)
    if (this.deps.gm && !this.myGrant()) return;
    // (Play opened here on an idle table: its computer should answer now, and the usual wait starts.)
    if (this.refIdle && (this.deps.watching?.() ?? false)) this.woken();
    // (An idle table's computer says it's here rarely: its silence means nothing until that long has passed too.)
    // (But the server said its connection is gone, and it hasn't come back: the usual wait, from when it was away.)
    const gone = this.refIdle && this.roll.away(this.refSession) ? this.roll.since(this.refSession)! + GONE_WAIT : null;
    const after = (this.deps.quietAfter ?? (this.deps.gm ? CAPS.coGmQuiet : CAPS.quiet)) + (this.refIdle && gone === null ? IDLE_AWAY_AFTER : 0);
    if (this.now() - Math.max(this.heard, gone ?? this.heard) < after) return;
    this.taking = true;
    try {
      this.heard = this.now();
      await this.takeOver();
      this.deps.told?.();
    } catch {
      // (Not now: looked at again in a moment.)
    } finally {
      this.taking = false;
    }
  }
  private taking = false;
  /** When this computer last looked whether the table's is quiet (the real clock: a long gap means it slept). */
  private looked = Date.now();
  /** Whether the table's computer last said the table is idle (nobody's Play window on it: it beats rarely, phase 11). */
  private refIdle = false;
  /** The session the table's computer last said it's here by. */
  private refSession: string | null = null;
  /** Who's connected, as the server says (a computer that crashed says nothing itself). */
  private readonly roll = new Roll(() => this.now(), () => !this.closed && this.deps.told?.());
  /** Somebody's Play window is on a table its computer called idle: it should say it's here at once; the usual wait starts now. */
  private woken() {
    if (!this.refIdle) return;
    this.refIdle = false;
    this.heard = this.now();
  }

  /** (For tests: whether this computer would take over now, and does.) */
  async quietNow(): Promise<void> {
    await this.quiet();
  }

  /** Whether this computer runs the table (else another of the GM's does, and this one waits: read-only). */
  get referee(): boolean {
    return this.role === 'referee';
  }

  /**
   * Which of the GM's computers runs the table (in the line). This one, if none does yet, or it did last; another's
   * goes on running it unless this one takes it over (`take`: Play opened here, or Take Over). Taking it over, this
   * computer takes in what the last one kept (the intents it took, who's at the table), so nothing is taken twice.
   */
  private async claim(take: boolean): Promise<void> {
    const r = await this.deps.server.referee(this.space);
    const mine = this.state.computer!;
    // (The GM back while a Co-GM's computer runs the table: taken back by itself only if Table Settings say so.)
    const coGmRuns = Boolean(r?.user && r.user !== this.deps.account.userId && this.gmsOwn);
    if (r && r.computer === mine && r.term === this.state.term) {
      this.term = r.term;
    } else if (!r || take || r.computer === mine || (coGmRuns && (this.deps.takeOverQuiet?.() ?? false))) {
      // A Co-GM takes the table only once the GM's computer has run it (it made the referee key).
      if (this.deps.gm && !r) throw new Error('The GM’s computer hasn’t run this table yet.');
      this.term = await this.deps.server.takeTable(this.space, mine);
    } else {
      this.term = 0;
      this.become('standby');
      // (Waiting: the campaign as the table has it, so this computer shows it and takes over from there.)
      await this.loadLedger(false).catch(() => {});
      return;
    }
    // What the computer that ran it last kept (this one, from before; another of the GM's; or a Co-GM's), and the
    // campaign as its last write left it: this computer starts exactly there.
    await this.loadLedger(true);
    this.state = { ...this.state, term: this.term };
    this.deps.keep(this.state);
    // (Who's taken up to where: what's kept, here or on the server; a stream not heard from in a long while, forgotten.)
    this.taken.clear();
    this.durable.clear();
    for (const [stream, t] of Object.entries(this.state.taken ?? {})) {
      this.taken.set(stream, { st: stream.slice(stream.indexOf(' ') + 1), q: t.q });
      this.durable.set(stream, t.q);
    }
    this.held.clear();
    this.seenIn.clear();
    this.become('referee');
    this.unwritten.clear();
    this.takeAsideBack();
    // (The referee key: made by the GM's computer the first time it runs the table, or again without a Co-GM no longer one.)
    if (this.gmsOwn) this.keyCopies();
  }

  /**
   * The referee's records from the server (ledger.ts): the referee keys this computer has, the state (merged into
   * what's kept here: the intents taken, who's at the table), and the campaign as the last whole write left it, which
   * goes into this computer's (`apply`: every record the table has replaces the one here; without, only while this
   * computer waits, for what it shows). Rows from an unfinished write are put right by the next.
   */
  private async loadLedger(apply: boolean, since = false) {
    const l = await readLedger(this.deps.server, this.deps.account, this.space, this.gmPublic(), since ? (this.ledgerRead ?? undefined) : undefined);
    this.ledgerRead = l;
    if (!l) {
      if (this.deps.gm) throw new Error('This computer has no copy of the referee key.');
      return;
    }
    const before = JSON.stringify(this.state);
    this.rks = l.keys;
    this.re = l.re;
    this.rows = l.rows;
    this.parts = new Map([...l.parts].map(([k, x]) => [k, { rid: x.rid, version: x.version, g: x.g, empty: !x.d }]));
    this.copies = l.copies;
    if (l.state) {
      let theirs = l.state as Partial<Shared>;
      // (Kept by a Co-GM's computer: who's at the table as it says is looked at by the GM's own before it signs for them, upkeep.)
      const by = l.by;
      if (this.gmsOwn && by && by !== this.deps.account.userId && theirs.people && typeof theirs.people === 'object') theirs = { ...theirs, people: Object.fromEntries(Object.entries(theirs.people).map(([u, x]) => [u, { ...x, by }])) };
      this.state = mergeShared(this.state, theirs);
    }
    this.state = { ...this.state, played: Math.max(l.played, 0) };
    // (A computer waiting reads this every few seconds: kept only when something's new.)
    if (JSON.stringify(this.state) !== before) this.deps.keep(this.state);
    this.restore(apply || this.role !== 'referee');
  }

  /**
   * The campaign as this computer has it, by `<collection>/<id>`: its own record, every record of it, and the tracks
   * of the GM's music its scenes and encounters play (a track is the GM's, not one campaign's: only those go with the
   * table, so a Co-GM's computer has them to publish and to play, with a track nobody has heard yet).
   */
  private campaign(): Map<string, TableChange> {
    const out = campaignRecords(this.records, [this.worldId]);
    const music = (this.records?.music ?? {}) as Record<string, unknown>;
    for (const id of trackIds([...out.values()].map((c) => c.record))) if (music[id] && typeof music[id] === 'object') out.set(`${TRACK}${id}`, { collection: 'music', id, record: music[id] });
    return out;
  }

  /**
   * The campaign here made what the table's last whole write says: each record the table has, as it has it. `all`: a
   * record of the campaign here that the table never had goes too (this computer applied it and lost the table before
   * writing it: thrown away, so nothing applied but unpublished stays on the wrong computer).
   */
  private restore(apply: boolean, all = false) {
    if (!apply || !this.records || !this.rows.size) return;
    const played = this.state.played ?? 0;
    const here = this.campaign();
    const music = (this.records.music ?? {}) as Record<string, unknown>;
    const out: TableChange[] = [];
    const local = (k: string) => {
      const [collection, ...rest] = k.split('/');
      return { collection: collection!, id: rest.join('/') };
    };
    for (const [k, row] of this.rows) {
      // (Where a file is: the referee's own, never a record of the campaign's.)
      if (k.startsWith(REF_FILE)) continue;
      const want = committed(row, played);
      const record = want === undefined || want === null ? null : renamed(want, this.me, this.deps.local);
      // (A track is the GM's own music: the table's word puts one here, and never takes one away.)
      const track = k.startsWith(TRACK);
      if (track && record === null) continue;
      const now = (track ? music[k.slice(TRACK.length)] : here.get(k)?.record) ?? null;
      if (JSON.stringify(now) === JSON.stringify(record) || (record === null && now === null)) continue;
      out.push({ ...local(k), record });
    }
    if (all) for (const [k, c] of here) if (!this.rows.has(k) && c.record && !k.startsWith(TRACK)) out.push({ ...local(k), record: null });
    if (!out.length) return;
    applyChanges(this.records, JSON.parse(JSON.stringify(out)) as TableChange[]);
    const copy = JSON.parse(JSON.stringify(out)) as TableChange[];
    this.deps.mine(copy);
    this.deps.show?.(copy);
    this.deps.restored?.();
  }

  /** The referee key's copies: one for the GM and each Co-GM; made again (a new key) when one isn't a Co-GM any more. */
  private keyCopies() {
    const cogms = Object.entries(this.state.people).filter(([, p]) => p.cogm).map(([u]) => u);
    const gone = [...this.copies.keys()].some((u) => u !== this.deps.account.userId && !cogms.includes(u) && this.copies.get(u)!.e > 0);
    if (!this.rks.size || gone) {
      this.re += 1;
      this.rks = new Map([[this.re, newRefereeKey()]]);
      this.rekey = this.rows.size > 0 || gone;
      this.stateDirty = true;
    }
    if (!this.state.ids) {
      this.state = { ...this.state, ids: toBase64(newRefereeKey()) };
      this.deps.keep(this.state);
      this.stateDirty = true;
    }
    if ([this.deps.account.userId, ...cogms].some((u) => this.copies.get(u)?.e !== this.re) || gone) this.stateDirty = true;
  }

  private become(role: 'referee' | 'standby') {
    if (this.role === role) return;
    this.role = role;
    // (Whether a Co-GM's computer may delete files is asked again each time it takes the table; and what's at the
    // table, afresh: another computer ran it meanwhile.)
    this.deletes = undefined;
    this.refKnown = false;
    if (role === 'referee') this.files?.fresh();
    if (role === 'standby') this.owedVerdicts.clear();
    this.deps.told?.();
  }

  /** Takes the table over (Play opened on it here, or Take Over): this computer runs it from now on, the other waits. */
  async takeOver(): Promise<void> {
    if (this.closed) return;
    await this.inLine(async () => {
      if (this.role === 'referee') return;
      this.records = this.deps.vault();
      await this.loadKeys();
      await this.claim(true);
      await this.readBack();
    });
    this.heard = this.now();
    if (this.gmsOwn) void this.takePublished();
    await this.upkeep();
    await this.publish();
    this.beat();
  }

  /** Another of the GM's computers may have taken the table over (the server says so on the channel): looked at. */
  private async refereeChanged() {
    this.heard = this.now();
    if (this.closed) return;
    const r = await this.deps.server.referee(this.space).catch(() => null);
    if (this.role !== 'referee') {
      // (The GM's computer, waiting while a Co-GM's took the table: taken back by itself if Table Settings say so.)
      if (r?.user && r.user !== this.deps.account.userId && this.gmsOwn && (this.deps.takeOverQuiet?.() ?? false)) void this.takeOver().then(() => this.deps.told?.(), () => {});
      return;
    }
    if (r && (r.computer !== this.state.computer || r.term !== this.term)) await this.lost();
  }

  /**
   * Another computer runs the table now: this one waits, and throws away what it applied but never wrote (the table's
   * last whole write is the campaign, here too), so nothing is applied twice and nothing unpublished stays here.
   */
  private async lost() {
    this.become('standby');
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.setAside();
    await this.loadLedger(false).catch(() => {});
    this.restore(true, true);
    void this.sendAside();
  }

  // -- The GM's own changes, kept aside when this computer loses the table ----------------------------------------

  /**
   * What the GM changed here that this computer applied but hadn't written when it lost the table: kept aside (with
   * what this computer keeps), as an intent for the computer that runs the table now, which judges it afresh
   * (referee.ts judgeReferee) and takes it once. A player's move isn't kept here: their own computer sends it again.
   */
  private setAside() {
    if (!this.gmsOwn || !this.unwritten.size) return;
    // (The last word on each record, in the order they were made; as the table knows the GM: by their Monospace account.)
    const last = renamed([...this.unwritten.values()].map((x) => x.change), this.deps.local, this.me);
    this.unwritten.clear();
    // (A lot of it: in several intents, each small enough to go as one sealed file.)
    const cuts: TableChange[][] = [[]];
    let size = 0;
    for (const c of last) {
      const n = JSON.stringify(c).length;
      if (cuts[cuts.length - 1]!.length && size + n > ASIDE_MOST) {
        cuts.push([]);
        size = 0;
      }
      cuts[cuts.length - 1]!.push(c);
      size += n;
    }
    let q = this.state.q ?? 0;
    const made = this.now();
    this.state = { ...this.state, stream: this.state.stream ?? randomUUID(), outbox: [...(this.state.outbox ?? []), ...cuts.map((changes) => ({ q: ++q, changes, made }))], q };
    this.deps.keep(this.state);
  }

  /**
   * A kept-aside change too big to go live, put where the computer that runs the table now reads it (AsideFile), once
   * for whoever runs it (again if that changed). Null: it can't go (bigger than BIG_INTENT_MOST, or no room).
   */
  private async asideFile(o: Aside, m: unknown): Promise<AsideFile | null> {
    const to = (await this.deps.server.referee(this.space))?.user ?? this.me;
    if (o.big && o.big.to === to) return o.big;
    const bytes = new TextEncoder().encode(JSON.stringify(m));
    if (bytes.length > BIG_INTENT_MOST) return null;
    const h = sha(bytes);
    const name = await fileName(this.deps.account, this.space, `aside ${to}`, h);
    const key = await fileKey(this.deps.account, this.space, `aside ${to}`, h);
    const sealed = await sealFile(key, bytes, this.space, name);
    const answer = to === this.deps.account.userId ? await this.deps.server.putOwnFile(name, sealed) : await this.deps.server.putFile(this.space, { audience: to, name }, sealed);
    if (answer === 'full') return null;
    if (o.big) void this.dropAsideFiles([o]);
    const big: AsideFile = { o: name, k: toBase64(key), h, n: bytes.length, to };
    this.state = { ...this.state, outbox: (this.state.outbox ?? []).map((x) => (x.q === o.q ? { ...x, big } : x)) };
    this.deps.keep(this.state);
    return big;
  }

  /** The sealed files of kept-aside changes that are done with (taken, too old, or this computer's own again): deleted. */
  private async dropAsideFiles(list: Aside[]) {
    for (const { big } of list) {
      if (!big) continue;
      if (big.to === this.deps.account.userId) await this.deps.server.deleteOwnFiles([big.o]).catch(() => {});
      else {
        await this.deps.server.deleteFiles(this.space, [{ audience: big.to, name: big.o }]).catch(() => {});
        this.files?.forget(big.to, big.o);
      }
    }
  }

  /** What's kept aside, sent to the computer that runs the table now: sealed with the referee key, signed by the GM. Again until it's answered; too old to mean what it meant, dropped, and said. */
  private async sendAside() {
    const outbox = this.state.outbox ?? [];
    if (this.closed || this.role === 'referee' || !outbox.length || !this.channel || !this.rks.size) return;
    this.asideAt = this.now();
    const stale = outbox.filter((o) => this.now() - o.made > STALE_AFTER);
    if (stale.length) {
      this.state = { ...this.state, outbox: outbox.filter((o) => !stale.includes(o)) };
      this.deps.keep(this.state);
      this.deps.note?.(STALE_NOTE);
      void this.dropAsideFiles(stale);
    }
    const low = this.state.outbox?.[0]?.q;
    for (const o of this.state.outbox ?? []) {
      const m = tableMessage({ type: 'changes', from: this.me, ownerId: this.me, changes: o.changes });
      let body: Record<string, unknown> = { m, q: o.q, st: this.state.stream, low, at: this.now() };
      // Too big to go live even in pieces: as a sealed file the computer that runs the table reads, its place and key
      // in the intent (as a player's big intent goes, phase 6). One that can't go even so stays kept, and is said, once:
      // it's this computer's again if it runs the table.
      if (o.big || !fitsLive(body)) {
        const big = await this.asideFile(o, m).catch(() => undefined);
        // (The cloud out of reach just now: again in a moment.)
        if (big === undefined) continue;
        if (!big) {
          if (!o.told) {
            this.state = { ...this.state, outbox: (this.state.outbox ?? []).map((x) => (x.q === o.q ? { ...x, told: true as const } : x)) };
            this.deps.keep(this.state);
            this.deps.note?.(ASIDE_BIG_NOTE);
          }
          continue;
        }
        body = { big, q: o.q, st: this.state.stream, low, at: this.now() };
      }
      const frame = await sealLiveFrame(this.deps.account, this.rks, this.re, this.space, 'intent', this.me, this.session, ++this.count, body);
      await this.channel?.send('intent', frame, undefined, GM_TOPIC).catch(() => {});
    }
  }

  private asideAt = 0;
  /** (For tests: how many of the GM's changes are kept aside, not yet taken by the computer that runs the table; and sent again now.) */
  aside(): number {
    return this.state.outbox?.length ?? 0;
  }
  asideNow(): Promise<void> {
    return this.sendAside();
  }

  /** The computer that runs the table answered what was kept aside: taken up to `q` (kept there); what it didn't take as sent is said, once, plainly. */
  private async heardVerdict(payload: unknown) {
    if (this.closed || !this.gmsOwn || !isLiveFrame(payload) || payload.a !== this.me || payload.e !== this.re || !this.state.outbox?.length) return;
    let data: Record<string, unknown> | undefined;
    for (const sign of this.signers()) if ((data = (await openLiveFrame(payload, this.rks, this.space, 'verdict', sign).catch(() => undefined)) as Record<string, unknown> | undefined)) break;
    if (!data || data.st !== this.state.stream || !Number.isSafeInteger(data.q) || typeof data.at !== 'number' || Math.abs(this.now() - data.at) > FRESH) return;
    const before = this.state.outbox.length;
    const done = this.state.outbox.filter((o) => o.q <= (data.q as number));
    this.state = { ...this.state, outbox: this.state.outbox.filter((o) => o.q > (data.q as number)) };
    if (before === this.state.outbox!.length) return;
    this.deps.keep(this.state);
    void this.dropAsideFiles(done);
    if (data.no === true) this.deps.note?.(REFUSED_NOTE);
    // (Taken, and written: the table as it is now, this computer's change in it, shown here again.)
    this.follow();
  }

  /**
   * This computer runs the table again with something still kept aside (nobody answered it): if the table's state says
   * it was taken, it's done; else it's the GM's own change again, here.
   */
  private takeAsideBack() {
    const outbox = this.state.outbox ?? [];
    if (!outbox.length || !this.gmsOwn) return;
    const taken = this.state.taken?.[`${this.me} ${this.state.stream}`]?.q ?? 0;
    const mine = outbox.filter((o) => o.q > taken).flatMap((o) => renamed(o.changes, this.me, this.deps.local));
    this.state = { ...this.state, outbox: [] };
    this.deps.keep(this.state);
    void this.dropAsideFiles(outbox);
    if (!mine.length) return;
    const copy = JSON.parse(JSON.stringify(mine)) as TableChange[];
    this.deps.mine(copy);
    this.deps.show?.(copy);
    this.changed(mine);
  }

  /** On the table's channel: who's there changed, a player's intent, a player asking for what they missed, a player saying they're here. Dropped, joined again. */
  private listen() {
    // (The table's topic, the referees' (the players' intents come there), and, on the GM's own computers, the GM's own:
    // the answer to what one of them kept aside. One pace for all of them.)
    const channel = framed(paced(this.deps.server.channel(this.space, { gm: true, mine: this.gmsOwn, as: this.session })), () => this.now());
    this.channel = channel;
    channel.join(
      (m) => {
        if (m.event === ROLL) this.roll.take(m.payload);
        else if (m.event === 'people') void this.upkeep().catch(() => {});
        else if (m.event === 'referee') void this.inLine(() => this.refereeChanged());
        else if (m.event === 'here') void this.hearHere(m.payload);
        // (Waiting: the table's computer wrote something. The server says so only for what didn't go live; a view heard says it too.)
        else if ((m.event === 'records' || m.event === 'view') && this.role !== 'referee') this.follow();
        else if (m.event === 'verdict') void this.heardVerdict(m.payload);
        else if (m.event === 'intent' || m.event === 'ask' || m.event === 'presence' || m.event === 'want') this.fromPlayer(m.event, m.payload);
      },
      (live) => {
        if (live || this.closed || this.channel !== channel) return;
        // (The connection dropped: joined again in a moment, and what's changed meanwhile published.)
        channel.leave();
        this.channel = null;
        const again = setTimeout(() => {
          if (this.closed || this.channel) return;
          this.listen();
          void this.measure();
          void this.publish().catch(() => this.later());
        }, 2000);
        again.unref?.();
      },
    );
  }

  /** Another computer that runs the table says it's here (the GM's other, or a Co-GM's): it isn't quiet. */
  private async hearHere(payload: unknown) {
    if (this.closed || !isLiveFrame(payload) || payload.a !== 'table' || payload.f === this.session) return;
    for (const sign of this.signers()) {
      const data = (await openLiveFrame(payload, this.keys, this.space, 'here', sign).catch(() => undefined)) as { at?: unknown; idle?: unknown; left?: unknown } | undefined;
      if (data && typeof data.at === 'number' && Math.abs(this.now() - data.at) <= FRESH) {
        this.heard = this.now();
        this.refSession = payload.f;
        this.roll.heard(payload.f);
        // (Its Ballad quit, and said so: its silence from now on means what it means, the usual wait.)
        this.refIdle = data.idle === true && data.left !== true;
        // (What's kept aside for the computer that runs the table: again, until it answers.)
        void this.sendAside();
        // (Waiting: what the table's computer wrote since, if anything, taken in: a write that went live isn't told of by the server.)
        if (this.role !== 'referee') this.follow();
        return;
      }
    }
  }

  /** Waiting: what the table's computer wrote, taken in a moment later (this computer shows the campaign as the table has it). */
  private follow(after = 1000) {
    if (this.following || this.closed) return;
    this.following = setTimeout(() => {
      this.following = null;
      if (this.role !== 'referee') void this.inLine(() => this.loadLedger(false, true)).catch(() => {});
    }, after);
    this.following.unref?.();
  }
  /** (A Co-GM's computer, waiting: its player's side heard the table change, so the campaign as the table has it is read at once.) */
  followSoon(): void {
    if (this.role !== 'referee') this.follow(250);
  }
  private following: ReturnType<typeof setTimeout> | null = null;

  /** The server's time against this computer's (the music's clock). */
  private async measure() {
    const offset = await measureClock(this.deps.server).catch(() => null);
    if (offset !== null) this.offset = offset;
  }

  private async loadKeys() {
    // (A key a Co-GM's computer made or handed on while it ran the table counts by the GM's grant for them: the GM's own signature.)
    this.keys = await openKeys(this.deps.account, this.space, await this.deps.server.keys(this.space), this.gmPublic(), (c) => grantHolds(this.gmSign(), this.space, c, c.grant));
    if (!this.keys.size) throw new Error('This computer can’t open the table’s key.');
  }

  /** What's published already (the GM may read it all): its versions, and what each says, so it's written again only when it changes. */
  private async readBack() {
    this.sent.clear();
    let cursor: unknown = null;
    for (let i = 0; i < 1000; i++) {
      const page = await this.deps.server.pullRecords(this.space, cursor);
      for (const row of page.records) {
        // (The referee's own records are ledger.ts's.)
        if (row.audience === REFEREE_AUDIENCE) continue;
        const sent = this.sent.get(row.audience) ?? new Map<string, Sent>();
        this.sent.set(row.audience, sent);
        const sign = this.gmSign();
        // (What's a player's alone opens with their own key; their key itself, and the table's view, with the table's.)
        const own = row.audience !== 'table' && this.state.people[row.audience] ? await this.openAny(row.sealed, this.audienceKeys(row.audience), { space: this.space, id: row.id, epoch: 1 }, row.audience) : undefined;
        const said = own ?? (await this.openAny(row.sealed, this.keys, { space: this.space, id: row.id, epoch: row.epoch }, row.audience));
        const m = said as { type?: string; changes?: TableChange[] } | undefined;
        if (m?.type === 'records' && m.changes?.length === 1) sent.set(keyOf(m.changes[0]!), { rid: row.id, version: row.version, json: JSON.stringify(m.changes[0]!.record) });
        else if (m?.type === 'player-key') sent.set(PLAYER_KEY, { rid: row.id, version: row.version, json: '' });
        else if (row.audience === 'table' && (await openRoster(row.sealed, this.keys, this.space, sign))) {
          // Who's at the table as it was signed: not signed again unless that's changed.
          sent.set(ROSTER, { rid: row.id, version: row.version, json: '' });
          const roster = await openRoster(row.sealed, this.keys, this.space, sign);
          if (roster) this.sawGrants(roster);
          if (roster && !roster.by && roster.gm && notBefore(roster.gm, this.listed)) this.listed = roster.gm;
          if (roster && roster.epoch === this.epoch()) {
            this.roster = roster;
            this.rosterSent = rosterPrint(roster.epoch, roster.members) + roster.n;
          }
        }
        // (What doesn't open: kept by its id, so it's written in its place.)
        else sent.set(`\u0000${row.id}`, { rid: row.id, version: row.version, json: '' });
      }
      cursor = page.cursor;
      if (!page.records.length) break;
    }
  }

  /** The GM's grants a list carries, if it stands on a later list of the GM's than those this computer has. */
  private sawGrants(roster: Roster) {
    if (!roster.gm || !notBefore(roster.gm, this.grantsAt)) return;
    this.grantsAt = roster.gm;
    this.grants = { ...(roster.grants ?? {}) };
  }
  /**
   * This Co-GM's own grant from the GM (what makes players take what this computer signs and seals), if it has one that
   * hasn't run out (roster.ts GRANT_FOR: nobody would take anything by an older one).
   */
  private myGrant(): Grant | null {
    const grant = this.deps.gm ? (this.grants[this.deps.account.userId] ?? null) : null;
    return grant && grantFresh(grant, this.now()) ? grant : null;
  }

  /** A record's id at the table: the key kept with the state (so the GM's computers and a Co-GM's work out the same), or the table's first. */
  private rid = (key: string) => (this.state.ids ? recordId(new Map([[1, fromBase64(this.state.ids)!]]), this.space, key) : recordId(this.keys, this.space, key));
  private audienceKeys(audience: string): SpaceKeys {
    if (audience === 'table') return this.keys;
    // (What's for the GM alone, between the computers that may run the table: the referee key.)
    if (audience === this.me) return this.rks;
    const own = this.state.people[audience]?.own;
    return new Map([[1, fromBase64(own ?? '')!]]);
  }
  private epoch = () => latestEpoch(this.keys);

  /**
   * The campaign changed on this computer: published a moment later. `own`: by the GM here, in their windows (not a
   * player's intent taken): kept aside if this computer loses the table before it's written.
   */
  changed(changes: TableChange[], own = true) {
    if (this.closed || !this.records) return;
    applyChanges(this.records, JSON.parse(JSON.stringify(changes)) as TableChange[]);
    if (own && this.gmsOwn && this.role === 'referee') {
      const w = this.worldId;
      for (const c of JSON.parse(JSON.stringify(changes)) as TableChange[]) {
        if (!(c.collection === 'worlds' ? c.id === w : ((c.record as { worldId?: unknown } | null) ?? (this.rows.get(keyOf(c))?.r as { worldId?: unknown } | null))?.worldId === w)) continue;
        this.unwritten.delete(keyOf(c));
        this.unwritten.set(keyOf(c), { change: c, n: ++this.made });
      }
    }
    // (The GM took an online player out of the campaign, or put one back: who's at the table is looked at again.)
    if (changes.some((c) => c.collection === 'worlds' && c.id === this.worldId)) void this.upkeep().catch(() => {});
    this.soon(positionsOnly(changes));
  }

  /**
   * Published a moment later (PUBLISH_AFTER). `positions`: nothing but a token, a mark or a template moved, which waits
   * CAPS.coalesce instead, so one moved again meanwhile goes once, as where it is then; anything else that comes while
   * it waits is published as soon as it would have been alone. What's published is the campaign as it is when the
   * moment comes, so the last position always goes.
   */
  private soon(positions = false) {
    if (this.closed || this.role !== 'referee') return;
    const due = Date.now() + (positions ? CAPS.coalesce : PUBLISH_AFTER);
    if (this.timer) {
      if (due >= this.timerDue) return;
      clearTimeout(this.timer);
    }
    this.timerDue = due;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.publish().catch(() => this.later());
    }, due - Date.now());
    this.timer.unref?.();
  }
  private timerDue = 0;

  /** Publishing didn't go through (the cloud out of reach, a new key): tried again in a while; what's changed since goes with it. */
  private later() {
    if (this.closed || this.retry || this.role !== 'referee') return;
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.publish().catch(() => this.later());
    }, this.full ? FULL_RETRY : 2000);
    this.retry.unref?.();
  }
  /** The table's records are full (the server refused a write for it): TABLE_FULL_NOTE was said. */
  private full = false;

  /** (For tests: everything changed has been published.) */
  async settle(): Promise<void> {
    if (this.timer || this.retry) {
      clearTimeout(this.timer ?? undefined);
      clearTimeout(this.retry ?? undefined);
      this.timer = null;
      this.retry = null;
      await this.publish().catch(() => this.later());
    }
    await this.beaten;
    await this.line;
    // (The files: uploaded, then published with their manifests.)
    if (this.files) {
      await this.files.settle();
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
        await this.publish().catch(() => this.later());
      }
      await this.line;
    }
  }

  /** (For tests: the table's files tidied now, not in a minute.) */
  tidyNow(): Promise<void> {
    return this.tidy(true);
  }

  private players(): string[] {
    return (this.roster?.members ?? []).filter((m) => m.role === 'player').map((m) => m.user);
  }

  /**
   * What each audience may see now, record by record (referee.ts onlineView), the GM's local account as their Monospace
   * one; and the files each audience's view refers to (a player's: those the table's doesn't).
   */
  private views(): { out: Map<string, Map<string, unknown>>; media: Map<string, Set<string>> } {
    const out = new Map<string, Map<string, unknown>>();
    const media = new Map<string, Set<string>>();
    const flat = (audience: string) => {
      const view = onlineView(this.records, this.worldId, audience);
      const m = new Map<string, unknown>();
      for (const [collection, list] of Object.entries(renamed(view ?? {}, this.deps.local, this.me))) for (const [id, record] of Object.entries(list)) m.set(`${collection}/${id}`, record);
      return m;
    };
    const table = flat(TABLE_AUDIENCE);
    table.set('meta/vault', { version: this.records?.version ?? 1 });
    out.set('table', table);
    const tableMedia = mediaIn(table.values());
    media.set('table', tableMedia);
    for (const player of this.players()) {
      const theirs = flat(player);
      const own = new Map<string, unknown>();
      for (const [key, record] of theirs) if (!table.has(key) || JSON.stringify(table.get(key)) !== JSON.stringify(record)) own.set(key, record);
      out.set(player, own);
      media.set(player, new Set([...mediaIn(theirs.values())].filter((f) => !tableMedia.has(f))));
    }
    return { out, media };
  }

  /**
   * Each audience's view with the manifests of the files it refers to (those ready: the rest a moment later). A file
   * this computer doesn't have (a Co-GM's computer and the GM's own maps; the GM's and what a Co-GM put at the table
   * while it ran it) keeps the manifest published for it: it's at the table already, whoever put it there.
   */
  private async withFiles(views: Map<string, Map<string, unknown>>, media: Map<string, Set<string>>) {
    const published = (audience: string, name: string): Record<string, unknown> | null => {
      const x = this.sent.get(audience)?.get(`media/${name}`);
      if (!x?.json || x.json === 'null') return null;
      const m = JSON.parse(x.json) as Record<string, unknown>;
      return m && !m.missing && (m.o || m.lib || m.url) ? m : null;
    };
    if (!this.files) {
      for (const [audience, names] of media) for (const name of names) if (published(audience, name)) views.get(audience)?.set(`media/${name}`, published(audience, name));
      return;
    }
    // (What another computer put at the table for a view, while it ran it: as it is, never sent again from here.)
    for (const [audience, names] of media) {
      for (const name of names) {
        const p = published(audience, name);
        if (p && manifestHolds(p, name) && p.o) await this.files.adopt(audience, name, p);
      }
    }
    const manifests = await this.files.manifestsFor(media);
    const used = new Map<string, Map<string, unknown>>();
    for (const [audience, names] of media) {
      const mine = manifests.get(audience);
      const list = new Map<string, unknown>();
      used.set(audience, list);
      for (const name of names) {
        const m = mine?.get(name) as { missing?: string } | undefined;
        const at = m && m.missing !== 'gone' ? m : (published(audience, name) ?? m);
        if (!at) continue;
        list.set(name, at);
        views.get(audience)?.set(`media/${name}`, at);
      }
    }
    this.manifests = used;
  }

  /**
   * The table's files this computer doesn't have (the GM's own computer, back: a map or a track a Co-GM put at the
   * table while theirs ran it): fetched, opened with the key its manifest gives, checked, and put beside the GM's
   * vault, as their own are, so the GM's windows show it too.
   */
  private async takePublished() {
    const media = this.deps.media;
    if (!media?.write || !media.has || this.closed) return;
    for (const [audience, sent] of this.sent) {
      for (const [key, x] of sent) {
        if (!key.startsWith('media/') || !x.json || x.json === 'null') continue;
        const m = JSON.parse(x.json) as { id?: unknown; kind?: unknown; o?: unknown; k?: unknown; h?: unknown; n?: unknown; missing?: unknown };
        const kind = typeof m.id === 'string' ? mediaKind(m.id) : null;
        if (!kind || m.missing || typeof m.o !== 'string' || typeof m.k !== 'string' || typeof m.h !== 'string' || typeof m.n !== 'number') continue;
        try {
          if (await media.has(kind, m.id as string)) continue;
          const sealed = await this.deps.server.getFile(this.space, { audience, name: m.o });
          const bytes = sealed && sealed.length <= FILE_MOST + 4096 ? await openFile(fromBase64(m.k)!, sealed, this.space, m.o) : null;
          if (!bytes || bytes.length !== m.n || sha(bytes) !== m.h || !bytesFit(m.id as string, bytes)) continue;
          await media.write(kind, m.id as string, bytes);
        } catch {
          // (Not now: it stays at the table, and the players see it.)
        }
      }
    }
  }

  /** What one of the GM's files is, in words (the Online card's biggest files): what shows it. */
  private label(name: string): string {
    const v = this.records ?? {};
    const kinds: [string, string][] = [['playScenes', 'Map'], ['handouts', 'Handout'], ['music', 'Track'], ['pcs', 'Portrait'], ['entries', 'Portrait'], ['monsters', 'Picture'], ['tokens', 'Token']];
    for (const [collection, what] of kinds) {
      for (const r of Object.values((v[collection] ?? {}) as Record<string, Record<string, unknown>>)) {
        if (!r || r.deletedAt || !mediaIn([r]).has(name)) continue;
        const called = typeof r.name === 'string' && r.name ? r.name : typeof r.title === 'string' ? r.title : '';
        return called ? `${what}: ${called}` : what;
      }
    }
    return 'A file';
  }

  /**
   * Publishes what changed since last time: each record that's new, changed or gone (a record saying it's gone: the
   * server can't take anything off anybody's table) for its audience, sealed with that audience's key and signed;
   * then the same, live, to whoever's listening. `all`: everything again (with a new key).
   */
  publish(all = false): Promise<void> {
    return this.inLine(async () => {
      if (this.closed || !this.records || this.role !== 'referee') return;
      // (The GM's own changes that are in what's written now: no longer to be kept aside once it's gone.)
      const pending = this.made;
      const written_ = () => {
        for (const [k, x] of this.unwritten) if (x.n <= pending) this.unwritten.delete(k);
      };
      const { out: views, media } = this.views();
      await this.withFiles(views, media);
      const refFiles = await this.refereeFiles(media.get('table') ?? new Set()).catch(() => null);
      const puts: Put[] = [];
      for (const [audience, now] of views) {
        const sent = this.sent.get(audience) ?? new Map<string, Sent>();
        this.sent.set(audience, sent);
        const keys = this.audienceKeys(audience);
        const place = async (key: string) => ({ space: this.space, id: sent.get(key)?.rid ?? (await this.rid(`${audience}/${key}`)), epoch: audience === 'table' ? this.epoch() : 1 });
        // Their own key comes first, sealed to them (so they can open what follows).
        // (From the GM; or, a Co-GM's computer running the table, from them: the record says who, and the players know them by the GM's list.)
        if (audience !== 'table' && (!sent.has(PLAYER_KEY) || all) && (this.gmsOwn || this.myGrant())) {
          const p = this.state.people[audience]!;
          const sealed = await sealPlayerKey(this.deps.account, fromBase64(p.own)!, fromBase64(p.key)!, this.space, audience);
          const at = { ...(await place(PLAYER_KEY)), epoch: this.epoch() };
          puts.push({ audience, id: at.id, base: sent.get(PLAYER_KEY)?.version ?? 0, key: PLAYER_KEY, json: '', sealed: await sealSigned(this.deps.account, this.keys, at, audience, { type: 'player-key', sealed: toBase64(sealed), ...(this.gmsOwn ? {} : { by: this.deps.account.userId }) }) });
        }
        const keysNow = new Set([...now.keys()]);
        const gone = [...sent.keys()].filter((k) => !k.startsWith('\u0000') && !keysNow.has(k) && sent.get(k)!.json !== 'null');
        for (const key of [...keysNow, ...gone]) {
          const record = now.has(key) ? now.get(key) : null;
          const json = JSON.stringify(record ?? null);
          if (!all && sent.get(key)?.json === json) continue;
          const [collection, ...rest] = key.split('/');
          const change: TableChange = { collection: collection!, id: rest.join('/'), record: record ?? null };
          const at = await place(key);
          puts.push({ audience, id: at.id, base: sent.get(key)?.version ?? 0, key, json, change, sealed: await sealSigned(this.deps.account, keys, at, audience, tableMessage({ type: 'records', to: audience, changes: [change] })) });
        }
      }
      // Who's at the table, signed, for the key in use.
      // (One a Co-GM signed, or the GM on another computer, stays as it is: this computer signs only its own.)
      const mine = this.roster && (this.gmsOwn ? !this.roster.by : this.roster.by === this.deps.account.userId);
      if (this.roster && mine && (all || this.rosterSent !== rosterPrint(this.roster.epoch, this.roster.members) + this.roster.n)) {
        const sent = this.sent.get('table')!;
        const id = sent.get(ROSTER)?.rid ?? (await this.rid(ROSTER));
        const sealed = this.gmsOwn ? await sealRoster(this.deps.account, this.space, this.keys, this.roster) : await sealRoster(this.deps.account, this.space, this.keys, this.roster, { grants: this.grants });
        puts.unshift({ audience: 'table', id, base: sent.get(ROSTER)?.version ?? 0, key: ROSTER, json: '', sealed, ...(this.gmsOwn ? { listed: { e: this.roster.epoch, n: this.roster.n } } : {}) });
        this.rosterSent = rosterPrint(this.roster.epoch, this.roster.members) + this.roster.n;
      }
      // What's taken, with what's published (phase 6): kept on the server too, for the next computer to run the table.
      this.prune();
      const taken = { ...(this.state.taken ?? {}) };
      // The campaign itself, what changed of it (and what an unfinished write left to put right): the referee's records.
      const play = await this.playPuts(all, refFiles);
      const withState = this.stateDirty || all || play.length > 0;
      if (!puts.length && !withState) {
        written_();
        return void (await this.answer());
      }
      puts.push(...play);
      this.stateDirty = false;
      const writing = (this.state.played ?? 0) + 1;
      const state = this.rks.size ? await sealRefereeState(this.rks, this.re, this.space, { ...this.shared(), played: writing }) : undefined;
      const written: typeof puts = [];
      // (One call takes so many records, and so many bytes: a big write goes in several, the state with the last.)
      const calls: (typeof puts)[] = [[]];
      let size = 0;
      for (const put of puts) {
        if (calls[calls.length - 1]!.length && (calls[calls.length - 1]!.length >= BATCH_MOST || size + put.sealed.length > BATCH_BYTES)) {
          calls.push([]);
          size = 0;
        }
        calls[calls.length - 1]!.push(put);
        size += put.sealed.length;
      }
      const batches = calls.length;
      // What this writes for the players all goes live from here too (below): the server needn't tell anybody that
      // something was written, which would be a second message to every computer for the same change. Not so when
      // something in it doesn't go live (who's at the table, a player's own key, a view too big even in pieces), when
      // it takes more than one call, or when this computer isn't on the channel: then the server tells, as it did.
      const quiet = batches === 1 && Boolean(this.channel) && this.allLive(puts);
      let untold = false;
      try {
        for (let b = 0; b < batches; b++) {
          const batch = calls[b]!;
          let answer;
          try {
            answer = await this.deps.server.putRecords(this.space, this.epoch(), batch.map(({ audience, id, sealed, base }) => ({ audience, id, sealed, base })), this.term, b === batches - 1 ? state : undefined, quiet);
          } catch (e) {
            this.stateDirty ||= withState;
            // (No room left for the table's records: said once, and tried again less often, until something's deleted.)
            if (e instanceof Error && /table is full/i.test(e.message) && !this.full) {
              this.full = true;
              this.deps.note?.(TABLE_FULL_NOTE);
            }
            throw e;
          }
          this.full = false;
          if ('refereeChanged' in answer) {
            // (Another computer runs the table now: this one writes nothing more, throws away what it didn't write, and waits.)
            await this.lost();
            return;
          }
          if ('keyChanged' in answer) {
            // (Another computer of the GM's gave it a new key: taken in, and everything again with it, next time.)
            this.stateDirty ||= withState;
            await this.loadKeys();
            this.rosterSent = '';
            throw new Error('The table has a new key.');
          }
          for (const p of batch) {
            const v = answer.written[`${p.audience}/${p.id}`];
            if (v === undefined) continue;
            if (p.row) this.rows.set(p.row.k, { ...p.row, rid: p.id, version: v });
            else if (p.part) this.parts.set(p.part.key, { rid: p.id, version: v, g: p.part.g, empty: p.part.empty });
            else if (p.copy) this.copies.set(p.copy.u, { rid: p.id, version: v, e: p.copy.e });
            else this.sent.get(p.audience)!.set(p.key, { rid: p.id, version: v, json: p.json });
            if (p.listed && notBefore(p.listed, this.listed)) this.listed = p.listed;
            if (p.audience !== REFEREE_AUDIENCE) written.push({ ...p, base: v });
          }
          if (quiet && written.length) untold = true;
          // (A referee row written meanwhile by another computer: read again, and written over next time.)
          if (batch.some((p) => p.audience === REFEREE_AUDIENCE && answer.refused.includes(`${REFEREE_AUDIENCE}/${p.id}`))) {
            await this.loadLedger(false).catch(() => {});
            this.stateDirty = true;
          }
          // (Written meanwhile by another computer of the GM's: what's there is read back, and written over next time.)
          if (answer.refused.length) await this.readBack();
        }
        if (withState && state) {
          for (const [stream, t] of Object.entries(taken)) this.durable.set(stream, t.q);
          // (The whole write went: its rows count from now on.)
          this.state = { ...this.state, played: writing };
          this.rekey = false;
          this.deps.keep(this.state);
        }
        written_();
        if (await this.sendLive(written)) untold = false;
        // The campaign changed where no view for the table shows it (a hidden token moved), and a Co-GM is here: their
        // computer shows the GM's view, so it's told at once, on the referees' topic alone, rather than at the next "here".
        // (And while the table is idle: a waiting computer hears "here" only every few minutes then.)
        if (quiet && play.length && !written.some((w) => w.audience === 'table' && w.change) && (this.idleSaid > 0 || this.coGms().some((u) => this.personNow(u).here))) {
          void this.channel?.send('records', {}, 'wrote', GM_TOPIC).catch(() => {});
        }
      } finally {
        // (Written without the server's notice, and it didn't all go live after all: said from here, so the players pull it.)
        if (untold) this.nudge();
      }
      await this.answer();
    }).then(() => this.tidy());
  }

  /**
   * The referee's records to write with what's published (ledger.ts): each record of the campaign that changed since the
   * last whole write (or all, `all`), each row an unfinished write left (put right), every row again with a new
   * referee key; and the key's copies, for the GM and each Co-GM (only the GM's computer makes them).
   */
  private async playPuts(all: boolean, refFiles: Map<string, RefFile> | null = null): Promise<Put[]> {
    if (!this.rks.size || !this.records) return [];
    const out: Put[] = [];
    const played = this.state.played ?? 0;
    const writing = played + 1;
    const now = this.campaign();
    // Where the files no view shows are, for the Co-GMs: as the GM's computer says now; any other leaves them as they are.
    if (refFiles) for (const [name, m] of refFiles) now.set(`${REF_FILE}${name}`, { collection: 'media', id: name, record: m });
    else for (const [k, row] of this.rows) if (k.startsWith(REF_FILE) && committed(row, played)) now.set(k, { collection: 'media', id: k.slice(REF_FILE.length), record: committed(row, played) });
    const keys = new Set([...now.keys(), ...this.rows.keys()]);
    const writingNow = new Set<string>();
    for (const k of keys) {
      const record = now.get(k)?.record ?? null;
      const online = record === null ? null : renamed(record, this.deps.local, this.me);
      const row = this.rows.get(k);
      const was = row ? (committed(row, played) ?? null) : null;
      const same = JSON.stringify(was) === JSON.stringify(online);
      if (same && row && row.g <= played && !all && !this.rekey) continue;
      if (same && !row && online === null) continue;
      const id = row?.rid ?? (await this.rid(`${REFEREE_AUDIENCE}/${k}`));
      // Where what it was (as the last whole write left it) lives, if that's in parts: they stay whole until this write is.
      const kept: PartRef | undefined = row ? (row.g <= played ? row.b : row.pb) : undefined;
      const cut = partsOf(online);
      // (Too big to keep with the table at all, PARTS_MOST: it stays the GM's computer's, as before.)
      if (cut === 'too-big') continue;
      const content: PlayRow = { k, g: writing, ...(kept ? { pb: kept } : { p: was }) };
      if (cut === 'inline') content.r = online;
      else {
        // In parts, in the slot what it was isn't in; the row names them.
        const slot = (kept ? 1 - kept.s : 0) as 0 | 1;
        content.b = { s: slot, of: cut.parts.length, g: writing };
        for (let i = 0; i < cut.parts.length; i++) {
          const key = partKey(k, slot, i);
          const at = this.parts.get(key);
          const pid = at?.rid ?? (await this.rid(`${REFEREE_AUDIENCE}/${key}`));
          const part: PartRow = { pt: k, s: slot, i, g: writing, d: cut.parts[i]! };
          out.push({ audience: REFEREE_AUDIENCE, id: pid, base: at?.version ?? 0, key: `\u0000part/${key}`, json: '', sealed: await sealRefereeRow(this.rks, this.re, this.space, pid, part), part: { key, g: writing, empty: false } });
        }
      }
      let sealed = await sealRefereeRow(this.rks, this.re, this.space, id, content);
      // (A row from before parts, too big with what it was as well: what it is now, alone.)
      if (sealed.length > ROW_MOST) {
        delete content.p;
        content.np = true;
        sealed = await sealRefereeRow(this.rks, this.re, this.space, id, content);
        if (sealed.length > ROW_MOST) continue;
      }
      writingNow.add(k);
      out.push({ audience: REFEREE_AUDIENCE, id, base: row?.version ?? 0, key: `\u0000play/${k}`, json: '', sealed, row: { k, g: writing, r: online, p: was, ...(content.b ? { b: content.b } : {}), ...(content.pb ? { pb: content.pb } : {}) } });
    }
    // Parts nothing names any more (their record's row is whole, and in the other slot or none): emptied, a few a write.
    let tidied = 0;
    for (const [key, at] of this.parts) {
      if (at.empty || tidied >= 32) continue;
      const k = key.slice(0, key.lastIndexOf('#'));
      const slot = Number(key.slice(key.lastIndexOf('#') + 1).split('/')[0]);
      const row = this.rows.get(k);
      if (writingNow.has(k) || (row && (row.g > played || row.b?.s === slot)) || this.rekey) continue;
      const part: PartRow = { pt: k, s: slot as 0 | 1, i: Number(key.split('/').pop()), g: writing, d: '' };
      out.push({ audience: REFEREE_AUDIENCE, id: at.rid, base: at.version, key: `\u0000part/${key}`, json: '', sealed: await sealRefereeRow(this.rks, this.re, this.space, at.rid, part), part: { key, g: writing, empty: true } });
      tidied++;
    }
    // The key's copies (the GM's computer's to make): theirs, each Co-GM's, and one that isn't a Co-GM any more, gone.
    if (this.gmsOwn) {
      const cogms = Object.entries(this.state.people).filter(([, p]) => p.cogm);
      const want: [string, Bytes | null][] = [[this.deps.account.userId, null], ...cogms.map(([u, p]) => [u, fromBase64(p.key)!] as [string, Bytes])];
      for (const [user, publicKey] of want) {
        const c = this.copies.get(user);
        if (c?.e === this.re) continue;
        const id = c?.rid ?? (await this.rid(`${REFEREE_AUDIENCE}/key/${user}`));
        const sealed = await sealRefereeKey(this.deps.account, this.rks.get(this.re)!, this.space, this.re, publicKey ? { user, publicKey } : null);
        out.push({ audience: REFEREE_AUDIENCE, id, base: c?.version ?? 0, key: `\u0000key/${user}`, json: '', sealed, copy: { u: user, e: this.re } });
      }
      for (const [user, c] of this.copies) {
        if (c.e === 0 || want.some(([u]) => u === user)) continue;
        const sealed = new TextEncoder().encode(JSON.stringify({ t: 'rk', u: user, e: 0, k: 'gone'.padEnd(32, '-') }));
        out.push({ audience: REFEREE_AUDIENCE, id: c.rid, base: c.version, key: `\u0000key/${user}`, json: '', sealed, copy: { u: user, e: 0 } });
      }
    }
    return out;
  }

  /** What goes to the GM's other computers with the referee's state: all but which computer this is. */
  private shared(): Shared {
    const { computer: _c, term: _t, stream: _s, q: _q, outbox: _o, oldLinks: _l, ...rest } = this.state;
    return rest;
  }

  /** Streams not heard from in so long that nothing taken from them could come again: forgotten (TAKEN_KEPT). */
  private prune() {
    const now = this.now();
    const taken = this.state.taken ?? {};
    const old = Object.entries(taken).filter(([, t]) => now - t.at > TAKEN_KEPT);
    if (!old.length) return;
    for (const [stream] of old) this.forget(stream);
    this.state = { ...this.state, taken: Object.fromEntries(Object.entries(taken).filter(([, t]) => now - t.at <= TAKEN_KEPT)) };
    this.deps.keep(this.state);
    this.stateDirty = true;
  }

  /** The table's files no view refers to any more: marked, and deleted after a while (files.ts). */
  private async tidy(now = false) {
    if (!this.files || this.closed) return;
    // A Co-GM's computer tidies only while it runs the table, knowing what the Co-GMs are told of (so it deletes
    // nothing of that), and if the server lets it (0047: without it, tidying waits for the GM's own, as before).
    if (!this.gmsOwn && (this.role !== 'referee' || !this.refKnown || !this.roster || !(await this.mayDelete()))) return;
    // (A file in the folder of somebody who isn't a Co-GM any more: gone at once, not in a week.)
    if (this.refGone.length) {
      const gone = this.refGone.splice(0);
      await this.deps.server.deleteFiles(this.space, gone).then(
        () => gone.forEach((f) => this.files?.forget(f.audience, f.name)),
        () => void this.refGone.push(...gone),
      );
    }
    // What's in use: what the views show, and what the Co-GMs are told of.
    const used = new Map([...this.manifests].map(([audience, list]) => [audience, new Map(list)]));
    for (const [name, m] of this.refUsed) if (m.a && m.o) used.set(m.a, (used.get(m.a) ?? new Map<string, unknown>()).set(`\u0000${name}`, m));
    await this.files.tidy(used as Map<string, Map<string, never>>, this.players(), now).catch(() => {});
  }

  // -- The referee's files: what no player's view shows, for the Co-GMs ----------------------------------------------

  /** What the Co-GMs are told of now (by file), and files to delete at once (in the folder of somebody named Co-GM no longer). */
  private refUsed = new Map<string, RefFile>();
  /** A Co-GM's computer: whether `refUsed` is what the referee's records say now (it tidies only then). */
  private refKnown = false;
  /** A Co-GM's computer: whether the server lets it delete the table's files while it runs the table (0047), as last asked. */
  private deletes: boolean | undefined;
  private async mayDelete(): Promise<boolean> {
    if (this.gmsOwn) return true;
    if (this.role !== 'referee') return false;
    return (this.deletes ??= await this.deps.server.deletesFiles(this.space).catch(() => false));
  }
  private readonly refGone: { audience: string; name: string }[] = [];
  private readonly fetching = new Map<string, Promise<Uint8Array | null>>();

  /**
   * The GM's computer, with a Co-GM named: every file the campaign's records refer to that the table's view doesn't show
   * (an unrevealed map, a track not played yet, a hidden creature's picture) is put at the table for the Co-GMs, sealed
   * with a key of its own, within the table's room (and leaving REFEREE_SPARE of it for what players are shown), and
   * where it is goes into the referee's records (RefFile). In a Co-GM's own folder (`holder`): 0038's rules let nobody
   * but them, the GM and the Co-GMs read it, so what a player was never shown doesn't reach their computer even sealed.
   * What the table's view shows is at the table already (a Co-GM's computer has it as a player's does): never put
   * there twice. A file only one player's view shows is named where it is.
   *
   * Nobody a Co-GM any more: nothing is told, and what was put in a folder of somebody who isn't one goes at once.
   * Null: not this computer's to say (a Co-GM's: the rows stay as the GM's computer left them).
   */
  private async refereeFiles(shown: Set<string>): Promise<Map<string, RefFile> | null> {
    if (!this.records) return null;
    if (!this.gmsOwn) return this.coGmFiles(shown);
    const out = new Map<string, RefFile>();
    const cogms = this.coGms().sort();
    const holder = !this.files || !cogms.length ? undefined : cogms.includes(this.state.holder ?? '') ? this.state.holder : cogms[0];
    if (holder !== this.state.holder) {
      const { holder: _was, ...rest } = this.state;
      this.state = holder ? { ...rest, holder } : rest;
      this.deps.keep(this.state);
      this.stateDirty = true;
    }
    if (holder && this.files) {
      const names = [...mediaIn([...this.campaign().values()].map((c) => c.record))].filter((n) => !shown.has(n));
      // (Which folder each goes in, or is in already: the holder's, unless a Co-GM's computer put it in its own.)
      const wants = new Map<string, Set<string>>([[holder, new Set<string>()]]);
      for (const name of names) {
        // (Only one player's view shows it: it's at the table for them, and the Co-GMs read every folder.)
        const theirs = [...this.manifests].find(([audience, list]) => audience !== 'table' && audience !== holder && (list.get(name) as Manifest | undefined)?.o);
        if (theirs) {
          out.set(name, { ...(theirs[1].get(name) as Manifest), a: theirs[0] });
          continue;
        }
        // Told of already, its sealed object in a Co-GM's folder (put there by this computer, another of the GM's, or
        // a Co-GM's that ran the table: phase 11, a Co-GM's own map on a scene nobody was shown): it stays as it is,
        // never put there twice; and this computer fetches it if it hasn't the file, for the GM's own windows.
        const told = this.refFile(name);
        const at = told && !told.missing && told.o && told.k && told.a && cogms.includes(told.a) ? told.a : holder;
        if (at === told?.a) {
          const { a: _a, ...m } = told;
          await this.files.adopt(at, name, m).catch(() => {});
          void this.takeRef(name, told);
        }
        wants.set(at, (wants.get(at) ?? new Set<string>()).add(name));
      }
      const made = await this.files.manifestsFor(wants);
      for (const [folder, list] of wants) {
        for (const name of list) {
          const m = made.get(folder)?.get(name);
          // (This computer of the GM's hasn't the file itself, but it's at the table from another: as it was told.)
          const was = m?.missing === 'gone' ? this.refFile(name) : null;
          if (was && !was.missing && (!was.a || cogms.includes(was.a))) out.set(name, was);
          else if (m) out.set(name, m.o ? { ...m, a: folder } : m);
        }
      }
    }
    // What was told before, in the folder of somebody who isn't a Co-GM now, and no view shows: deleted at once.
    const played = this.state.played ?? 0;
    for (const [k, row] of this.rows) {
      if (!k.startsWith(REF_FILE)) continue;
      const was = committed(row, played) as RefFile | null | undefined;
      const now = out.get(k.slice(REF_FILE.length));
      if (!was?.a || !was.o || (now?.a === was.a && now.o === was.o) || cogms.includes(was.a)) continue;
      if ([...(this.manifests.get(was.a)?.values() ?? [])].some((m) => (m as Manifest).o === was.o)) continue;
      if (!this.refGone.some((f) => f.audience === was.a && f.name === was.o)) this.refGone.push({ audience: was.a, name: was.o });
    }
    this.refUsed = out;
    return out;
  }

  /**
   * A Co-GM's computer running the table (phase 11): the rows as they are, and, for a file the campaign's records refer
   * to that no view shows and the rows don't tell of (a map this Co-GM, or another through this computer, put on a
   * scene nobody was shown yet, while the GM's computer is away), one more: the file sealed in this Co-GM's own folder
   * at the table (theirs to add to; the GM and the Co-GMs read it, no player), and where it is. So the GM's computer,
   * back, and another Co-GM's show the map, not its placeholder. Within what one player may put at a table (0038).
   */
  private async coGmFiles(shown: Set<string>): Promise<Map<string, RefFile> | null> {
    const media = this.deps.media;
    if (!this.files || !media?.has || !this.myGrant()) return null;
    const played = this.state.played ?? 0;
    const out = new Map<string, RefFile>();
    for (const [k, row] of this.rows) {
      const was = k.startsWith(REF_FILE) ? (committed(row, played) as RefFile | null | undefined) : null;
      if (was) out.set(k.slice(REF_FILE.length), was);
    }
    // (What tidying must leave alone: everything the Co-GMs are told of.)
    this.refUsed = out;
    this.refKnown = true;
    const me = this.deps.account.userId;
    const want = new Set<string>();
    for (const name of mediaIn([...this.campaign().values()].map((c) => c.record))) {
      if (shown.has(name)) continue;
      const told = this.refFile(name);
      // (Told of already: as the GM's computer, this one or another Co-GM's left it.)
      if (told && !told.missing) continue;
      const kind = mediaKind(name);
      if (kind && (await media.has(kind, name).catch(() => false))) want.add(name);
    }
    if (!want.size) return out;
    const made = (await this.files.manifestsFor(new Map([[me, want]]))).get(me);
    for (const name of want) {
      const m = made?.get(name);
      if (m && !m.missing) out.set(name, m.o ? { ...m, a: me } : m);
    }
    return out;
  }

  /** The GM's computer: a file a Co-GM's computer put at the table for the referees, which this one hasn't: fetched, for the GM's own windows (and to put there itself if that Co-GM is named no longer). */
  private async takeRef(name: string, m: RefFile) {
    const media = this.deps.media;
    if (!media?.has || !media.write || this.closed) return;
    if (await media.has(m.kind, name).catch(() => true)) return;
    if (await this.fetchRef(name).catch(() => null)) this.deps.told?.();
  }

  /** What the referee's records say of a file no view shows (a Co-GM's computer asks), or null: nothing, or nothing shaped as it should be. */
  private refFile(name: string): RefFile | null {
    const row = this.rows.get(`${REF_FILE}${name}`);
    const m = row ? (committed(row, this.state.played ?? 0) as RefFile | null | undefined) : null;
    if (!m || !manifestHolds(m, name) || (m.a !== undefined && !(typeof m.a === 'string' && /^[0-9a-f-]{36}$/.test(m.a)))) return null;
    return m;
  }

  /**
   * A Co-GM's computer: one of the GM's files that no view has shown, fetched from where the referee's records say it
   * is (a sealed object at the table, opened with the key they give; or its catalog address), checked as anything from
   * the table is (its size, its hash, what its bytes say it is), and kept here with the table's files. Null: it can't be had.
   */
  private fetchRef(name: string): Promise<Uint8Array | null> {
    const going = this.fetching.get(name);
    if (going) return going;
    const work = (async () => {
      const m = this.refFile(name);
      const media = this.deps.media;
      if (!m || m.missing || m.lib || !media) return null;
      let bytes: Uint8Array | null = null;
      if (m.o && m.k && m.a) {
        const sealed = await this.deps.server.getFile(this.space, { audience: m.a, name: m.o });
        bytes = sealed && sealed.length <= FILE_MOST + 4096 ? await openFile(fromBase64(m.k)!, sealed, this.space, m.o) : null;
      } else if (m.url && media.fetch) bytes = await media.fetch(m.url).catch(() => null);
      if (!bytes || bytes.length !== m.n || sha(bytes) !== m.h || !bytesFit(name, bytes)) return null;
      await media.write?.(m.kind, name, bytes);
      return bytes;
    })().finally(() => this.fetching.delete(name));
    this.fetching.set(name, work);
    return work;
  }

  /**
   * A Co-GM's computer: where one of the GM's files that no player's view shows is, for their Play window (the GM's
   * view): the Library's own, or kept here with the table's files (fetched first, if it isn't yet). Null: the
   * referee's records don't tell of it (a view shows it: it comes as a player's does), or it can't be had.
   */
  async refereeFile(name: string): Promise<{ where: 'table'; kind: MediaKind } | { where: 'library'; lib: string } | null> {
    const m = this.refFile(name);
    if (!m || m.missing || this.closed) return null;
    if (m.lib) return { where: 'library', lib: m.lib };
    if (await (this.deps.media?.has?.(m.kind, name) ?? Promise.resolve(false)).catch(() => false)) return { where: 'table', kind: m.kind };
    return (await this.fetchRef(name).catch(() => null)) ? { where: 'table', kind: m.kind } : null;
  }

  /** The table's room, as the GM's Online card shows it (null: no files here, or not known yet). */
  room(): Promise<TableRoom | null> {
    return this.files ? this.files.room() : Promise.resolve(null);
  }
  private rosterSent = '';

  /** What goes live of some records written for an audience: the records, and each one's id and version. */
  private liveView(audience: string, list: { rid: string; version: number; change: TableChange }[]) {
    return { m: tableMessage({ type: 'records', to: audience, changes: list.map((x) => x.change) }), ver: list.map((x) => [x.rid, x.version]) };
  }

  /**
   * Whether everything a write holds for the players will also go live from here: each record a change (not who's at
   * the table, nor a player's own key: those are only pulled), for an audience this computer speaks to, and each
   * audience's view small enough for the channel. The referee's own records count for nothing here: a computer waiting
   * follows them when it hears this one.
   */
  private allLive(puts: Put[]): boolean {
    const by = new Map<string, { rid: string; version: number; change: TableChange }[]>();
    for (const p of puts) {
      if (p.audience === REFEREE_AUDIENCE) continue;
      if (!p.change || (p.audience !== 'table' && !this.state.people[p.audience])) return false;
      by.set(p.audience, [...(by.get(p.audience) ?? []), { rid: p.id, version: p.base + 1, change: p.change }]);
    }
    for (const [audience, list] of by) if (!fitsLive(this.liveView(audience, list))) return false;
    return true;
  }

  /**
   * Something was written that the server told nobody of and that didn't go live: said on the table's topic as the
   * server says it (`records`, nothing about what), so the players pull it.
   */
  private nudge() {
    void this.channel?.send('records', {}, 'records').catch(() => {});
  }

  /**
   * What was just written, live: one message for each audience, sealed with its key and signed, with each record's id
   * and version. False: not all of it went (no channel just now, or a view too big).
   */
  private async sendLive(written: { audience: string; id: string; base: number; change?: TableChange }[]): Promise<boolean> {
    if (!this.channel) return false;
    let all = true;
    const by = new Map<string, { rid: string; version: number; change: TableChange }[]>();
    for (const w of written) {
      if (w.change) by.set(w.audience, [...(by.get(w.audience) ?? []), { rid: w.id, version: w.base, change: w.change }]);
      else all = false;
    }
    for (const [audience, list] of by) {
      const data = this.liveView(audience, list);
      // (Too big to go live even in pieces: the players pull it, told that something was written. Its number isn't taken, so nobody waits for it.)
      if (!fitsLive(data) || (audience !== 'table' && !this.state.people[audience])) {
        all = false;
        continue;
      }
      await this.say('view', audience, data);
    }
    return all && Boolean(this.channel);
  }

  /**
   * Something live for one audience, numbered in order for it (`s`) and kept a while (a player who missed it asks):
   * signed, sealed with the audience's key, with when it was sent.
   */
  private async say(event: 'view' | 'verdict', audience: string, body: Record<string, unknown>) {
    const s = (this.seq.get(audience) ?? 0) + 1;
    this.seq.set(audience, s);
    const data = { ...body, s };
    const kept = [...(this.recent.get(audience) ?? []), { s, event, data }];
    this.recent.set(audience, kept.slice(-RECENT_MOST));
    await this.sendFrame(event, audience, data);
    // (A Co-GM's own computer beside this one: handed over, as the channel won't bring it back.)
    if (this.deps.loop && (audience === 'table' || audience === this.deps.account.userId)) this.deps.loop.toGuest(event, audience, this.session, { ...data, at: this.now() });
  }

  private async sendFrame(event: string, audience: string, data: Record<string, unknown>) {
    if (!this.channel) return;
    if (audience !== 'table' && audience !== this.me && !this.state.people[audience]) return;
    if (audience === this.me && !this.rks.size) return;
    const frame = await sealLiveFrame(this.deps.account, this.audienceKeys(audience), audience === 'table' ? this.epoch() : audience === this.me ? this.re : 1, this.space, event, audience, this.session, ++this.count, { ...data, at: this.now() });
    // (What's for the table, on the table's topic; what's for one person, on theirs: only their computers hear it.)
    await this.channel?.send(event, frame, undefined, audience === 'table' ? undefined : audience);
  }

  private now = () => this.deps.now?.() ?? Date.now();

  /** Says the GM is here (their Ballad is running), and whether their Play window is open on the table: signed and sealed with the table's key. */
  beat(): void {
    // (Only the computer that runs the table says the GM is here: the other of theirs is only watching.)
    if (this.closed || !this.channel || this.role !== 'referee') return;
    const idle = this.idleNow();
    // (Gone idle: said twice, a beat apart, so one lost on the way doesn't read as this computer gone.)
    this.idleSaid = idle ? this.idleSaid + 1 : 0;
    this.beatAt = this.now();
    const said = { at: this.now(), watching: this.deps.watching?.() ?? false, ...(idle ? { idle: true } : {}) };
    this.beaten = sealLiveFrame(this.deps.account, this.keys, this.epoch(), this.space, 'here', 'table', this.session, ++this.count, said)
      .then((frame) => this.channel?.send('here', frame, 'here'))
      .catch(() => {});
    this.deps.loop?.toGuest('here', 'table', this.session, said);
    // (The GM's word for its Co-GMs, signed a day ago or more: signed again while this computer is at the table.)
    const r = this.roster;
    if (this.gmsOwn && r && !r.by && r.members.some((m) => m.cogm) && !(typeof r.t === 'number' && this.now() - r.t < GRANT_RENEW)) void this.upkeep().catch(() => {});
  }
  private beaten: Promise<unknown> = Promise.resolve();

  /**
   * Whether anybody's Play window is on the table (phase 11): this computer's, or a player's computer that said so
   * lately. Nobody's, for IDLE_GRACE: the table is idle, and this computer says it's here only every IDLE_EVERY.
   */
  private idleNow(): boolean {
    const now = this.now();
    let playing = this.deps.watching?.() ?? false;
    for (const theirs of this.presence.values()) for (const [k, p] of theirs) if (p.watching && now - p.at < PLAYER_AWAY_AFTER && !this.roll.away(k)) playing = true;
    if (playing) this.playedAt = now;
    return now - this.playedAt >= IDLE_GRACE;
  }
  /** When a Play window was last on the table, when this computer last said it's here, and how many times it has said the table is idle since it went idle. */
  private playedAt = Number.NEGATIVE_INFINITY;
  private beatAt = 0;
  private idleSaid = 0;
  /** Every HERE_EVERY: "here", unless the table is idle and it was said lately enough. */
  private tick() {
    if (this.idleNow() && this.idleSaid >= 2 && this.now() - this.beatAt < IDLE_EVERY) return;
    this.beat();
  }
  /** (For tests: whether this computer takes the table to be idle.) */
  get idle(): boolean {
    return this.idleNow();
  }

  // -- A player's computer, live (phase 3) ------------------------------------

  /**
   * What a player's computer said on the channel: from somebody let in (as this computer let them in), sealed with
   * their own key (an intent, an ask) or the table's (presence), signed with their key, counted, sent lately, and not
   * too much. Then in its turn.
   */
  private fromPlayer(event: string, payload: unknown) {
    if (this.closed || !isLiveFrame(payload)) return;
    const frame = payload;
    // (The GM's own, from a computer of theirs that doesn't run the table: what it kept aside, sealed with the referee key.)
    const fromGm = frame.a === this.me;
    const who = fromGm ? null : this.state.people[frame.a];
    if (fromGm ? event !== 'intent' : !who) return;
    const now = this.now();
    const times = (this.times.get(frame.a) ?? []).filter((t) => now - t < PLAYER_WINDOW);
    if (times.length >= PLAYER_IN_WINDOW) return;
    times.push(now);
    this.times.set(frame.a, times);
    // (Waiting while another of the GM's computers runs the table: who's here is heard, nothing else is taken.)
    if (this.role !== 'referee' && event !== 'presence') return;
    void this.inLine(async () => {
      if (this.role !== 'referee' && event !== 'presence') return;
      const keys = fromGm ? this.rks : event === 'presence' ? this.keys : this.audienceKeys(frame.a);
      if (fromGm ? frame.e !== this.re : event === 'presence' ? frame.e !== this.epoch() : frame.e !== 1) return;
      const data = (await openLiveFrame(frame, keys, this.space, event, who ? fromBase64(who.sign)! : this.gmSign())) as Record<string, unknown> | undefined;
      if (!data || typeof data.at !== 'number' || Math.abs(this.now() - data.at) > FRESH) return;
      // (Taken once: its count is new, within that computer's session; one the network brought late is still taken.)
      if (!this.counts.take(`${frame.a} ${frame.f}`, frame.n)) return;
      if (event === 'presence') return this.saw(frame.a, frame.f, data);
      if (event === 'ask') return this.resend(frame.a, data);
      if (event === 'want') return this.wanted(frame.a, data);
      await this.intent(frame.a, data);
    });
  }

  /**
   * One of a player's computers says it's at the table (or, `left`, that it's gone): by its session, so a player on
   * two computers is here while either is, and gone only when both are (phase 6).
   */
  private saw(user: string, session: string, data: Record<string, unknown>) {
    const before = this.personNow(user);
    this.roll.heard(session);
    const theirs = this.presence.get(user) ?? new Map<string, Seen>();
    this.presence.set(user, theirs);
    const watching = data.watching === true && data.left !== true;
    if (data.left === true) theirs.delete(session);
    else theirs.set(session, { at: this.now(), watching, idle: data.idle === true && !watching });
    // (Computers not heard from in a long while: forgotten.)
    for (const [k, v] of theirs) if (this.now() - v.at > 4 * awayAfter(v)) theirs.delete(k);
    // A Play window on a table that was idle: its computer says it's here at once (and every 10 s again), and a
    // computer waiting starts its usual wait for that. A computer that just joined an idle table is answered too (it
    // would wait minutes for the next "here").
    if (this.role === 'referee') {
      const was = this.idleSaid > 0;
      if ((watching && was) || (data.hi === true && data.left !== true && was && this.now() - this.beatAt > HI_GAP)) this.beat();
    } else if (watching) this.woken();
    const after = this.personNow(user);
    if (before.here !== after.here || before.watching !== after.watching || before.computers !== after.computers) this.deps.told?.();
  }

  /** Whether a player is here (any computer of theirs said so lately), watching (any one's Play window), on how many computers. */
  private personNow(user: string): { here: boolean; watching: boolean; computers: number } {
    const now = this.now();
    const fresh = [...(this.presence.get(user) ?? [])].filter(([k, p]) => now - p.at < awayAfter(p) && !this.roll.away(k)).map(([, p]) => p);
    return { here: fresh.length > 0, watching: fresh.some((p) => p.watching), computers: fresh.length };
  }

  /** A player's computer couldn't fetch a file from its catalog address (phase 6): the GM's computer uploads it after all. */
  private wanted(user: string, data: Record<string, unknown>) {
    const name = data.name;
    if (typeof name !== 'string' || !mediaKind(name)) return;
    if (this.files?.want(name, ['table', user])) this.soon();
  }

  /** A player who missed what went live to them (or the table) asks for it again: sent again, if it's still kept. */
  private async resend(user: string, data: Record<string, unknown>) {
    const { a, from, to, f } = data;
    if (f !== this.session || (a !== 'table' && a !== user) || typeof from !== 'number' || typeof to !== 'number' || to < from || to - from > RECENT_MOST) return;
    for (const r of this.recent.get(a) ?? []) if (r.s >= from && r.s <= to) await this.sendFrame(r.event, a, r.data);
  }

  /** A player's intent: taken in the order they made it (waiting for one that's missing), once. */
  private async intent(user: string, data: Record<string, unknown>) {
    const { q, st, low } = data;
    if (!Number.isSafeInteger(q) || !Number.isSafeInteger(low) || typeof st !== 'string' || st.length > 64 || (low as number) > (q as number)) return;
    // Each of a player's computers has a stream of its own (phase 5: their laptop and their desktop at the same table).
    const stream = `${user} ${st}`;
    let t = this.taken.get(stream);
    // Taken already (kept, phase 6: across this computer starting again, or another of the GM's taking over): answered, not taken again.
    if (t && (q as number) <= t.q) return this.verdict(user, stream, q as number);
    // Too big to go live (phase 6): it came as a sealed file at the table, which the intent gives the key of.
    const m = data.m === undefined && data.big !== undefined ? await this.bigIntent(user, data.big) : data.m;
    if (!isTableMessage(m) || !['changes', 'leaveCampaign', 'leaveSheet', 'answer'].includes(m.type) || (m as TableIntent).from !== user) return;
    if (data.m !== undefined && JSON.stringify(m).length > FRAME_MOST) return;
    const files: Record<string, PlayerFile> = {};
    if (data.files && typeof data.files === 'object' && !Array.isArray(data.files)) for (const [name, f] of Object.entries(data.files as Record<string, unknown>).slice(0, 20)) if (mediaKind(name) && isPlayerFile(f)) files[name] = f;
    const sent: Sent_ = { m: m as TableIntent, q: q as number, st, low: low as number, at: data.at as number, files };
    // A stream not seen before (a computer started again, or this one did): from the first it's still waiting on.
    if (!t) {
      const theirs = [...this.taken.keys()].filter((k) => k.startsWith(`${user} `));
      // (Too many of theirs: the one heard from longest ago is forgotten.)
      if (theirs.length >= STREAMS_MOST) this.forget(theirs.sort((x, y) => (this.state.taken?.[x]?.at ?? 0) - (this.state.taken?.[y]?.at ?? 0))[0]!);
      t = { st, q: sent.low - 1 };
      this.taken.set(stream, t);
    }
    const held = this.held.get(stream) ?? new Map<number, Sent_>();
    this.held.set(stream, held);
    if (held.size < WAITING_MOST) held.set(sent.q, sent);
    while (held.has(t.q + 1)) {
      const next = held.get(t.q + 1)!;
      held.delete(next.q);
      // A player's own pictures the intent refers to (a brought character's portrait): into the GM's vault first.
      await this.takeFiles(user, next);
      t.q = next.q;
      // Kept at once (here, and with what's published next), before anything's answered.
      this.state = { ...this.state, taken: { ...(this.state.taken ?? {}), [stream]: { q: t.q, at: this.now() } } };
      this.deps.keep(this.state);
      this.stateDirty = true;
      const { corrections, refused } = this.judgeIntent(next.m, user);
      if (refused) this.refusedQ.add(`${stream} ${next.q}`);
      const kept = this.verdicts.get(stream) ?? new Map<number, TableChange[]>();
      kept.set(next.q, corrections);
      for (const k of [...kept.keys()]) if (k <= next.q - VERDICTS_KEPT) kept.delete(k);
      this.verdicts.set(stream, kept);
      // (A token, a mark or a template moved, and nothing else: answered with the positions' publish, a little later.)
      this.verdict(user, stream, next.q, next.m.type === 'changes' && positionsOnly(next.m.changes));
    }
  }

  /** An intent that came as a sealed file at the table (phase 6: too big to go live): fetched, opened with the key it came with, checked, and deleted. */
  private async bigIntent(user: string, big: unknown): Promise<unknown> {
    if (!isPlayerFile(big) || big.n > BIG_INTENT_MOST) return undefined;
    // The GM's own, kept aside on a computer of theirs that lost the table: in the GM's own files (this is another of
    // their computers), or in this Co-GM's folder at the table. The computer that sent it deletes it, once it's answered.
    if (user === this.me) {
      try {
        const sealed = this.gmsOwn ? await this.deps.server.getOwnFile(big.o) : await this.deps.server.getFile(this.space, { audience: this.deps.account.userId, name: big.o });
        const bytes = sealed && sealed.length <= BIG_INTENT_MOST + 4096 ? await openFile(fromBase64(big.k)!, sealed, this.space, big.o) : null;
        if (!bytes || bytes.length !== big.n || sha(bytes) !== big.h) return undefined;
        return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
      } catch {
        return undefined;
      }
    }
    try {
      const sealed = await this.deps.server.getFile(this.space, { audience: user, name: big.o });
      const bytes = sealed && (await openFile(fromBase64(big.k)!, sealed, this.space, big.o));
      if (!bytes || bytes.length !== big.n || sha(bytes) !== big.h) return undefined;
      await this.deps.server.deleteFiles(this.space, [{ audience: user, name: big.o }]).catch(() => {});
      this.files?.forget(user, big.o);
      return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    } catch {
      return undefined;
    }
  }

  /**
   * A player's own pictures an intent's records show (phase 6: a brought character's portrait, their token's picture),
   * which the GM hasn't: fetched from the player's folder at the table, opened with the key the intent gave, checked
   * (its size, its hash, and that its bytes are a picture of the kind its name says), and put beside the GM's vault, as
   * their own pictures are. From there it goes to the table as any of the GM's files does, if a view shows it.
   */
  private async takeFiles(user: string, sent: Sent_) {
    const media = this.deps.media;
    if (!media?.write || sent.m.type !== 'changes' || !Object.keys(sent.files).length) return;
    // (A player's: their sheets' and tokens' pictures. The GM's or a Co-GM's: whatever their changes show, a scene's map and its music too.)
    const level = this.levelOf(user);
    const shown = mediaIn(sent.m.changes.filter((c) => level !== 'player' || c.collection === 'pcs' || c.collection === 'tokens').map((c) => c.record));
    for (const [name, f] of Object.entries(sent.files)) {
      const kind = mediaKind(name);
      if (!shown.has(name) || !kind || (level === 'player' && kind !== 'maps')) continue;
      try {
        if (await (media.has?.(kind, name) ?? Promise.resolve(false))) continue;
        const sealed = await this.deps.server.getFile(this.space, { audience: user, name: f.o });
        const bytes = sealed && sealed.length <= FILE_MOST + 4096 ? await openFile(fromBase64(f.k)!, sealed, this.space, f.o) : null;
        if (!bytes || bytes.length !== f.n || sha(bytes) !== f.h || !bytesFit(name, bytes)) continue;
        await media.write(kind, name, bytes);
        // (Taken: the player's copy at the table goes; the table gets the GM's, as any of theirs. A Co-GM's computer
        // without 0047 can't: it stays until the GM's own tidies.)
        if (await this.mayDelete()) {
          await this.deps.server.deleteFiles(this.space, [{ audience: user, name: f.o }]).then(
            () => this.files?.forget(user, f.o),
            () => {},
          );
        }
      } catch {
        // (Not now: the portrait shows its initials until it comes with another change.)
      }
    }
  }

  /** A stream of a player's computer forgotten (the one heard from longest ago, when they have too many; or one not heard from in so long nothing could come again). */
  private forget(stream: string) {
    this.taken.delete(stream);
    this.held.delete(stream);
    this.verdicts.delete(stream);
    this.durable.delete(stream);
    this.owedVerdicts.delete(stream);
    if (this.state.taken?.[stream]) {
      const { [stream]: _gone, ...rest } = this.state.taken;
      this.state = { ...this.state, taken: rest };
      this.deps.keep(this.state);
    }
  }

  /**
   * An intent judged by the referee, as this computer holds the campaign, and what was taken applied: into the GM's
   * vault (their main window saves it), to their Play window, and published. The truth for what wasn't taken as sent.
   */
  private judgeIntent(sent: TableIntent, user: string): { corrections: TableChange[]; refused: boolean } {
    const none = { corrections: [], refused: false };
    if (!this.records) return none;
    // (Online the GM goes by their Monospace account; here, by their own.)
    const m = renamed(sent, this.me, this.deps.local);
    if (m.type === 'act' || m.ownerId !== this.deps.local) return none;
    const level = this.levelOf(user);
    let changes: TableChange[] = [];
    let corrections: TableChange[] = [];
    // The GM's own (from a computer of theirs that doesn't run the table) and a Co-GM's: the GM's rights at the table.
    if (m.type === 'changes' && level !== 'player') {
      ({ taken: changes, corrections } = judgeReferee(m, this.records, this.worldId, level, this.coGms(), new Set(this.state.made ?? [])));
      this.noteMade(changes, level);
    }
    else if (m.type === 'changes') ({ taken: changes, corrections } = judgeOnline(m, this.records, this.worldId));
    else if (m.type === 'leaveCampaign' && m.worldId === this.worldId) changes = leftCampaign(m, this.records)?.changes ?? [];
    else if (m.type === 'leaveSheet' && m.worldId === this.worldId) changes = leftSheet(m, this.records) ?? [];
    // (An email invite answered isn't one of a campaign online: those stay the one-computer table's.)
    if (changes.length) {
      const copy = JSON.parse(JSON.stringify(changes)) as TableChange[];
      this.deps.mine(copy);
      this.deps.show?.(copy);
      this.changed(changes, false);
    }
    return { corrections: renamed(corrections, this.deps.local, this.me), refused: level !== 'player' && corrections.length > 0 };
  }
  /**
   * What a Co-GM made at the table (a record the campaign hadn't, taken from them) is remembered as a Co-GM's, theirs to
   * delete again; one deleted for good, forgotten. (Before the changes are applied: `records` is the campaign as it was.)
   */
  private noteMade(taken: TableChange[], level: 'gm' | 'cogm') {
    const was = new Set(this.state.made ?? []);
    const made = new Set(was);
    for (const c of taken) {
      if (c.collection === 'worlds') continue;
      const key = keyOf(c);
      const here = (this.records?.[c.collection] as Record<string, unknown> | undefined)?.[c.id];
      if (!c.record) made.delete(key);
      else if (!here && level === 'cogm') {
        made.delete(key);
        made.add(key);
      }
    }
    if (made.size === was.size && [...made].every((k) => was.has(k))) return;
    this.state = { ...this.state, made: [...made].slice(-MADE_MOST) };
    this.deps.keep(this.state);
    this.stateDirty = true;
  }
  /** Whose rights somebody's changes are judged with: the GM's own, a Co-GM's (the GM's roster names them), or a player's. */
  private levelOf(user: string): 'gm' | 'cogm' | 'player' {
    return user === this.me ? 'gm' : this.state.people[user]?.cogm ? 'cogm' : 'player';
  }
  private coGms = (): string[] => Object.entries(this.state.people).flatMap(([u, x]) => (x.cogm ? [u] : []));
  /** The GM's and Co-GMs' intents some of which wasn't taken as sent (by `<stream> <number>`): their verdict says so. */
  private readonly refusedQ = new Set<string>();

  /**
   * A player's intent is answered (taken, up to its number, or taken already): owed until what's taken is kept on the
   * server (with what's published next), then the verdict (`answer`) says which are taken, all up to the last kept,
   * with the truth for one that wasn't taken as sent.
   */
  private verdict(user: string, stream: string, q: number, positions = false) {
    const owed = this.owedVerdicts.get(stream) ?? { user, qs: new Set<number>() };
    owed.qs.add(q);
    this.owedVerdicts.set(stream, owed);
    this.soon(positions);
  }

  /** The verdicts owed, for what's kept on the server: each stream's taken up to there, with what wasn't taken as sent. */
  private async answer() {
    for (const [stream, owed] of [...this.owedVerdicts]) {
      const t = this.taken.get(stream);
      const kept = this.durable.get(stream);
      if (!t || kept === undefined) continue;
      const done = [...owed.qs].filter((q) => q <= kept).sort((a, b) => a - b);
      if (!done.length) continue;
      const c = done.flatMap((q) => this.verdicts.get(stream)?.get(q) ?? []);
      // (A change of the GM's or a Co-GM's that wasn't taken as they made it: said to them, once.)
      const no = done.filter((q) => this.refusedQ.delete(`${stream} ${q}`)).length > 0;
      const body = { q: kept, st: t.st, c, ...(no ? { no: true } : {}) };
      // (The truth too big to go live: the player's computer shows what it has of the table for those, which is it.)
      await this.say('verdict', owed.user, fitsLive(body) ? body : { q: kept, st: t.st, c: [], more: true, ...(no ? { no: true } : {}) });
      for (const q of done) owed.qs.delete(q);
      if (!owed.qs.size) this.owedVerdicts.delete(stream);
    }
  }

  /** Who's at the table now: the GM, and each player let in, whether their Ballad is running and their Play window is on the table. */
  people(): TablePerson[] {
    return [
      { user: this.me, name: this.deps.name, role: 'gm', here: !this.closed, watching: this.deps.watching?.() ?? false, you: true },
      ...Object.entries(this.state.people).map(([user, p]): TablePerson => {
        const { here, watching, computers } = this.personNow(user);
        return { user, name: p.name, role: 'player', here, watching, you: false, computers };
      }),
    ];
  }

  /** (For tests: what was live for an audience, as numbered.) */
  numbered(audience: string): number {
    return this.seq.get(audience) ?? 0;
  }

  /** An invite link: anyone who opens it can ask to join; this computer lets them in. */
  async invite(campaign: string): Promise<string> {
    const secret = newSecret();
    const id = randomUUID();
    // (With the newest of the GM's lists published now: whoever joins with this link takes no older one, so a Co-GM named
    // no longer before it was made is one for nobody who comes with it, whatever the server shows them.)
    const card = { world: this.worldId, campaign, gm: { user: this.me, name: this.deps.name, key: toBase64(this.deps.account.publicKey), sign: toBase64(this.deps.account.signPublic) }, ...(this.listed ? { floor: { ...this.listed } } : {}) };
    // (Kept before it's made: a hello that shows it counts from the moment anybody can have it.)
    this.state = { ...this.state, invites: { ...this.state.invites, [id]: secret } };
    this.deps.keep(this.state);
    // (With the referee's state too: another of the GM's computers can then let in whoever comes with it.)
    this.stateDirty = true;
    this.soon();
    await this.deps.server.createInvite({ id, space: this.space, hash: await tokenHash(await linkToken(secret)), card: await sealCard(this.deps.account, secret, this.space, id, card), days: null, uses: null });
    this.inviteCount++;
    return inviteLink(secret, await keyPrint(this.deps.account.signPublic));
  }

  /**
   * Who's at the table, looked at again: a newcomer whose hello shows an invite of this computer's is let in (their
   * copy of the key in use, sealed from the GM to them; their own key; into the campaign's players); a player the
   * GM took out of the campaign (or who left the table) is off it, and the table gets a new key, which everyone
   * else is given.
   *
   * A Co-GM's computer running the table does the same with what it has (the invites' secrets and who's at the
   * table came with the referee's state): the key sealed from the Co-GM, with the GM's grant for them; a player
   * taken off only if the GM's Table Settings say Co-GMs may, and never a Co-GM. The GM's own computer, when it runs
   * the table again, looks at each person a Co-GM let in (`checked`), and signs the list itself.
   */
  upkeep(): Promise<void> {
    return this.inLine(async () => {
      if (this.closed || this.role !== 'referee') return;
      // (A Co-GM's computer without the GM's grant for it yet can't seal a key anybody would take: it waits.)
      const grant = this.myGrant();
      if (!this.gmsOwn && !grant) return;
      const members = await this.deps.server.members(this.space);
      const world = this.records?.worlds?.[this.worldId];
      const inCampaign = new Set((world?.tabletop?.members ?? []).map((m) => m.accountId));
      let people = { ...this.state.people };
      const added: { user: string; name: string }[] = [];
      let gone = false;
      await this.tellRemoves(world).catch(() => {});
      // The GM's computer, back: whoever a Co-GM's let in is looked at (their hello shows an invite of the GM's, with
      // the keys the Co-GM's computer took); anybody else it let in is off the table, and the table gets a new key.
      if (this.gmsOwn) {
        for (const [user, p] of Object.entries(people)) {
          if (!p.by) continue;
          const m = members.find((x) => x.user === user && x.role === 'player');
          const hello = m?.hello ? await this.newcomer(user, m.hello) : null;
          if (hello && toBase64(hello.publicKey) === p.key && toBase64(hello.signPublic) === p.sign) {
            const { by: _by, ...rest } = p;
            people = { ...people, [user]: rest };
            continue;
          }
          if (m) await this.deps.server.removeMember(this.space, user);
          const { [user]: _out, ...rest } = people;
          people = rest;
          this.sent.delete(user);
          gone = true;
        }
      }
      this.waiting.clear();
      for (const m of members) {
        if (m.role !== 'player') continue;
        if (!m.admitted) {
          const hello = m.hello ? await this.newcomer(m.user, m.hello) : null;
          if (!hello) continue;
          // Let in: the key in use, sealed from the GM (or the Co-GM whose computer runs the table) to them.
          const epoch = this.epoch();
          // (A server that doesn't let a Co-GM's computer do this yet, before 0040: they wait for the GM's, as they did.)
          const answer = await this.deps.server.admit(this.space, m.user, epoch, await this.keyTo(m.user, this.keys.get(epoch)!, hello.publicKey, epoch), this.term).catch((e: unknown) => {
            if (!this.gmsOwn && e instanceof CloudError && e.why === 'denied') return 'denied' as const;
            throw e;
          });
          if (answer === 'denied') continue;
          if (answer === 'referee_changed') return this.become('standby');
          if (answer !== 'ok') {
            await this.loadKeys();
            continue;
          }
          people = { ...people, [m.user]: { key: toBase64(hello.publicKey), sign: toBase64(hello.signPublic), name: hello.name, own: toBase64(newPlayerKey()), at: this.now(), ...(this.gmsOwn ? {} : { by: this.deps.account.userId }) } };
          added.push({ user: m.user, name: hello.name });
        }
      }
      const admitted = new Set(members.filter((m) => m.admitted && m.role === 'player' && (people[m.user] || !this.state.people[m.user])).map((m) => m.user));
      for (const a of added) admitted.add(a.user);
      // Not in the campaign here, though let in, and never in it since this computer began running the table: if the
      // campaign here is older than their being let in, it hasn't caught up (phase 6: another of the GM's computers let
      // them in), and they're put back. Otherwise the GM (or they) took them out: off the table.
      const changedAt = Date.parse(String((world as { updatedAt?: unknown } | undefined)?.updatedAt ?? '')) || 0;
      const stale = [...admitted].filter((u) => people[u] && !inCampaign.has(u) && !this.seenIn.has(u) && !added.some((a) => a.user === u) && (people[u]!.at ?? 0) > changedAt);
      const back = [...added, ...stale.map((u) => ({ user: u, name: people[u]!.name }))];
      // Into the campaign's players (its GM can take them out there, as anybody).
      if (back.length && world) {
        const tabletop = { ...world.tabletop, members: [...(world.tabletop?.members ?? []).filter((x) => !back.some((a) => a.user === x.accountId)), ...back.map((a) => ({ accountId: a.user, name: a.name, online: true }))] };
        const change: TableChange = { collection: 'worlds', id: this.worldId, record: { ...world, tabletop, updatedAt: new Date(Math.max(this.now(), changedAt + 1)).toISOString() } };
        applyChanges(this.records!, [JSON.parse(JSON.stringify(change)) as TableChange]);
        this.deps.mine([change]);
        if (!this.gmsOwn) this.deps.show?.([JSON.parse(JSON.stringify(change)) as TableChange]);
        for (const a of back) inCampaign.add(a.user);
      }
      for (const u of inCampaign) this.seenIn.add(u);
      // Taken out of the campaign by the GM (or, the GM's Table Settings allowing, by a Co-GM): off the table.
      const mayRemove = this.gmsOwn || coGmsRemove((world?.tabletop as { table?: unknown } | undefined)?.table);
      for (const user of [...admitted]) {
        if (inCampaign.has(user) || added.some((a) => a.user === user)) continue;
        if (people[user] && !inCampaign.has(user)) {
          // (A Co-GM's computer never takes a Co-GM off, and nobody unless it may: that waits for the GM's.)
          if (!mayRemove || (!this.gmsOwn && people[user]!.cogm)) continue;
          const out = await this.deps.server.removeMember(this.space, user).catch((e: unknown) => {
            if (e instanceof CloudError && e.why === 'denied') return null;
            throw e;
          });
          if (out === null) continue;
          admitted.delete(user);
          gone = true;
        }
      }
      // Left the table, or taken off it: not on the list any more. (The key in use made since they went, by the
      // computer that ran the table then: its list for that key hasn't got them, and no newer key is needed.)
      for (const user of Object.keys(people)) {
        if (admitted.has(user)) continue;
        const { [user]: _left, ...rest } = people;
        people = rest;
        this.sent.delete(user);
        if (!(this.roster && this.roster.epoch === this.epoch() && !this.roster.members.some((m) => m.user === user))) gone = true;
        else this.stateDirty = true;
      }
      // Who's Co-GM, as the server has it (the GM names them: setCoGm).
      const cogm = new Set(members.filter((m) => m.cogm).map((m) => m.user));
      for (const [user, p] of Object.entries(people)) if (Boolean(p.cogm) !== cogm.has(user)) people = { ...people, [user]: { ...p, ...(cogm.has(user) ? { cogm: true } : {}), ...(!cogm.has(user) ? { cogm: undefined } : {}) } };
      for (const p of Object.values(people)) if (!p.cogm) delete p.cogm;
      const cogmsChanged = JSON.stringify(Object.keys(people).filter((u) => people[u]!.cogm)) !== JSON.stringify(Object.keys(this.state.people).filter((u) => this.state.people[u]!.cogm));
      if (JSON.stringify(people) !== JSON.stringify(this.state.people)) this.stateDirty = true;
      this.state = { ...this.state, people };
      this.deps.keep(this.state);
      if (cogmsChanged && this.gmsOwn) this.keyCopies();
      if (gone) await this.newKey();
      await this.signRoster();
      this.deps.told?.();
    }).then(() => (this.dirtyAfterUpkeep ? this.publish(this.dirtyAfterUpkeep === 'all') : this.stateDirty ? this.soon() : undefined)).finally(() => (this.dirtyAfterUpkeep = null));
  }
  private dirtyAfterUpkeep: 'all' | 'some' | null = null;

  /** The GM's computer tells the server whether Co-GMs may take a player off the table (Table Settings), when that's changed. */
  private async tellRemoves(world: unknown) {
    if (!this.gmsOwn) return;
    const on = coGmsRemove((world as { tabletop?: { table?: unknown } } | undefined)?.tabletop?.table);
    if ((this.state.removes ?? false) === on) return;
    await this.deps.server.setCoGmRemoves(this.space, on);
    this.state = { ...this.state, removes: on };
    this.deps.keep(this.state);
    this.stateDirty = true;
  }

  /**
   * A copy of one of the table's keys for somebody at it, from this computer: the GM's own (sealed with their account
   * key, or from them to a player), or a Co-GM's (sealed from them, with the GM's grant for them: sealing.ts
   * sealKeyFromCoGm; their own copy with their account key).
   */
  private async keyTo(user: string, key: Bytes, publicKey: Bytes, epoch: number): Promise<Bytes> {
    if (user === this.deps.account.userId) return sealOwn(this.deps.account, key, this.space, epoch);
    if (this.gmsOwn) return sealFromOwner(this.deps.account, key, publicKey, this.space, epoch, user);
    const grant = this.myGrant();
    if (!grant) throw new Error('This computer has no grant from the GM.');
    return sealKeyFromCoGm(this.deps.account, grant, key, publicKey, this.space, epoch, user);
  }

  /** A newcomer's hello, if it shows one of this computer's invites: its name and keys. */
  private async newcomer(user: string, sealed: Bytes) {
    for (const secret of Object.values(this.state.invites)) {
      const hello = await openHello(sealed, await linkKeys(secret), this.space, user);
      if (hello && (await helloShows(hello, this.space, user, secret))) {
        if (!this.state.people[user]) this.waiting.set(user, hello.name);
        return hello;
      }
    }
    return null;
  }

  /**
   * A new key for the table (somebody's gone): sealed to everyone still let in (from the GM, or from the Co-GM whose
   * computer runs the table, with the GM's grant), and everything published again with it.
   */
  private async newKey() {
    for (let i = 0; i < 3; i++) {
      const epoch = this.epoch();
      const next = newSpaceKey();
      const members = await this.deps.server.members(this.space);
      const publicOf = (user: string): Bytes | null => (user === this.deps.account.userId ? this.deps.account.publicKey : user === this.me ? this.gmPublic() : this.state.people[user] ? fromBase64(this.state.people[user]!.key) : null);
      const to = await Promise.all(members.filter((m) => m.admitted).map(async (m) => ({ user: m.user, sealed: publicOf(m.user) ? await this.keyTo(m.user, next, publicOf(m.user)!, epoch + 1) : null })));
      // (Somebody let in this computer doesn't know: taken off first.)
      const unknown = to.filter((t) => !t.sealed);
      // (What a Co-GM's computer isn't let do, the GM's Table Settings or a server before 0040: left for the GM's own.)
      const refused = (e: unknown) => {
        if (!this.gmsOwn && e instanceof CloudError && e.why === 'denied') return 'denied' as const;
        throw e;
      };
      for (const u of unknown) if ((await this.deps.server.removeMember(this.space, u.user).catch(refused)) === 'denied') return;
      const answer = await this.deps.server.rotateKey(this.space, epoch, to.filter((t) => t.sealed) as { user: string; sealed: Bytes }[], this.term).catch(refused);
      if (answer === 'denied') return;
      if (answer === 'referee_changed') return this.become('standby');
      if (answer === 'ok') {
        this.keys = new Map([...this.keys, [epoch + 1, next]]);
        this.roster = null;
        this.dirtyAfterUpkeep = 'all';
        return;
      }
      await this.loadKeys();
    }
  }

  /**
   * Who's at the table, for the key in use: the GM and the players let in, as this computer took them from their
   * hellos. The GM's computer signs it (again, itself, after a Co-GM's signed one); a Co-GM's running the table signs
   * it as a Co-GM, when who's at the table changed (roster.ts: the players take it by the GM's grant).
   */
  private async signRoster() {
    const gm = this.deps.gm;
    const first: RosterEntry = gm ? { user: gm.user, key: gm.key, sign: gm.sign, role: 'gm', name: gm.name } : { user: this.me, key: toBase64(this.deps.account.publicKey), sign: toBase64(this.deps.account.signPublic), role: 'gm', name: this.deps.name };
    const members: RosterEntry[] = [first, ...Object.entries(this.state.people).map(([user, p]) => ({ user, key: p.key, sign: p.sign, role: 'player' as const, name: p.name, ...(p.cogm ? { cogm: true } : {}) }))];
    const epoch = this.epoch();
    const was = this.roster;
    // (The GM's own, naming a Co-GM, signed a while ago: signed again, so the grants don't run out while the GM's computer is about.)
    const renew = this.gmsOwn && members.some((m) => m.cogm) && !(typeof was?.t === 'number' && this.now() - was.t < GRANT_RENEW);
    if (was && was.epoch === epoch && rosterPrint(epoch, was.members) === rosterPrint(epoch, members) && !(this.gmsOwn && was.by) && !renew) return;
    // (A Co-GM's list names as Co-GMs only those the GM's grants do.)
    if (!this.gmsOwn && (!this.myGrant() || members.some((m) => m.cogm && !this.grants[m.user]))) return;
    this.roster = { epoch, n: was && was.epoch === epoch ? was.n + 1 : 1, members, ...(this.gmsOwn ? { t: this.now() } : { by: this.deps.account.userId }) };
    // (The GM's word had run out: what a Co-GM's computer signed meanwhile counted for nobody, so everything is
    // published again, signed by the GM.)
    if (renew && typeof was?.t === 'number' && this.now() - was.t > GRANT_FOR) this.dirtyAfterUpkeep = 'all';
    this.dirtyAfterUpkeep ??= 'some';
  }

  /**
   * The GM names a player at the table Co-GM, or not (the Players card): the server's word first (0038 set_cogm: from
   * then on they may take the table and write its records), then the roster says so (players take what they sign as
   * the referee's), and the referee key is sealed to them, or made again without them. Only the GM's computer; one
   * waiting takes the table over first (it's the one that seals the key).
   */
  async setCoGm(user: string, on: boolean): Promise<void> {
    if (!this.gmsOwn || this.closed) throw new Error('Only the GM names a Co-GM.');
    if (!this.state.people[user]) throw new Error('They aren’t at the table online.');
    if (this.role !== 'referee') await this.takeOver();
    await this.inLine(async () => {
      if (!(await this.deps.server.setCoGm(this.space, user, on))) throw new Error('They aren’t at the table online.');
      const p = this.state.people[user];
      if (!p) return;
      const { cogm: _was, ...rest } = p;
      this.state = { ...this.state, people: { ...this.state.people, [user]: on ? { ...rest, cogm: true } : rest } };
      // (Named no longer, with invite links about that were made before: the GM is offered new ones, never made to.)
      if (!on && p.cogm && Object.keys(this.state.invites).length) this.state = { ...this.state, oldLinks: true };
      this.deps.keep(this.state);
      this.stateDirty = true;
      this.keyCopies();
      await this.signRoster();
      this.dirtyAfterUpkeep = null;
    });
    await this.publish();
    this.deps.told?.();
  }

  /**
   * Replace Invite Links (offered after a Co-GM is named no longer; the GM's choice): every invite link made so far
   * stops working (deleted on the server, its secret forgotten here: nobody is let in by one any more), and a new one
   * is made, which names the newest of the GM's lists (sealing.ts Card.floor), so whoever joins with it takes no
   * older list and no Co-GM named no longer, whatever the server shows them. People already at the table stay.
   */
  async replaceInvites(campaign: string): Promise<string> {
    if (!this.gmsOwn || this.closed) throw new Error('Only the GM replaces the invite links.');
    if (this.role !== 'referee') await this.takeOver();
    // (Anybody a Co-GM's computer let in with an old link is looked at first, while this computer still knows the link.)
    await this.upkeep();
    await this.publish();
    await this.inLine(async () => {
      const there = await this.deps.server.invites(this.space);
      const ids = [...new Set([...there.map((i) => i.id), ...Object.keys(this.state.invites)])];
      for (const id of ids) await this.deps.server.deleteInvite(id);
      const { oldLinks: _was, ...rest } = this.state;
      this.state = { ...rest, invites: {}, revoked: [...(this.state.revoked ?? []), ...ids].slice(-REVOKED_MOST) };
      this.inviteCount = 0;
      this.deps.keep(this.state);
      this.stateDirty = true;
    });
    const link = await this.invite(campaign);
    this.deps.told?.();
    return link;
  }

  /** The GM keeps the old invite links (the offer above, declined): not offered again until another Co-GM is named no longer. */
  keepInvites(): void {
    if (!this.state.oldLinks) return;
    const { oldLinks: _was, ...rest } = this.state;
    this.state = rest;
    this.deps.keep(this.state);
    this.deps.told?.();
  }

  /** (For tests: the referee key's number, and how many of the campaign's records the table keeps for the referee.) */
  ledger(): { re: number; rows: number; played: number } {
    return { re: this.re, rows: this.rows.size, played: this.state.played ?? 0 };
  }

  /** A Co-GM's computer: its own player's intent, handed over here (the channel never brings back what this computer sent). */
  fromHere(user: string, data: Record<string, unknown>): void {
    if (this.closed || this.role !== 'referee' || !this.state.people[user]) return;
    void this.inLine(() => this.intent(user, { ...data, at: this.now() }));
  }

  /** This computer's session on the channel (what a player's computer beside it takes the GM's frames by). */
  get sessionId(): string {
    return this.session;
  }

  /** What the GM's windows show of the table. */
  status(): Pick<OnlineCampaign, 'people' | 'invites' | 'standby' | 'oldLinks'> {
    const at = new Map(this.people().map((p) => [p.user, p]));
    const people: OnlinePerson[] = [...Object.entries(this.state.people).map(([user, p]) => ({ user, name: p.name, state: 'in' as const, here: at.get(user)?.here ?? false, watching: at.get(user)?.watching ?? false, ...(p.cogm ? { cogm: true } : {}) })), ...[...this.waiting].filter(([u]) => !this.state.people[u]).map(([user, name]) => ({ user, name, state: 'waiting' as const }))];
    return { people, invites: Object.keys(this.state.invites).length || this.inviteCount, standby: this.role !== 'referee', ...(this.state.oldLinks && this.gmsOwn ? { oldLinks: true } : {}) };
  }

  /** Stops (signed out, the app closing): nothing more is sent. The table stays: players see the last published state. */
  close(): void {
    // (What the GM changed here and this computer hadn't written yet: kept, for whichever computer runs the table when it's back.)
    if (!this.closed && this.role === 'referee') this.setAside();
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.retry) clearTimeout(this.retry);
    if (this.beating) clearInterval(this.beating);
    this.roll.close();
    if (this.quietTimer) clearInterval(this.quietTimer);
    if (this.following) clearTimeout(this.following);
    this.files?.close();
    this.channel?.leave();
    this.channel = null;
  }

  /**
   * Ballad quits here (or the account signs out): the computer that runs the table says it's going (`left`), so nobody
   * waits out an idle table's long silence to learn it; then as close(). A crash says nothing: the silence tells.
   */
  async quit(): Promise<void> {
    const channel = this.channel;
    if (!this.closed && channel && this.role === 'referee') {
      const said = { at: this.now(), watching: false, left: true };
      this.deps.loop?.toGuest('here', 'table', this.session, said);
      await sealLiveFrame(this.deps.account, this.keys, this.epoch(), this.space, 'here', 'table', this.session, ++this.count, said)
        .then((frame) => channel.send('here', frame, 'here'))
        .catch(() => {});
    }
    this.close();
  }

  /** There may be room again in the GM's storage: files that didn't fit are tried once more. */
  roomAgain(): void {
    this.files?.roomAgain();
  }

  /** Takes the campaign offline: its table goes, with everything published, for everyone. */
  async stop(): Promise<void> {
    this.close();
    // Its files first (at once, so their room is free; what this can't, the suite's hourly cleanup deletes).
    await this.files?.deleteAll().catch(() => {});
    await this.deps.server.deleteSpace(this.space);
    this.deps.keep(null);
  }
}
