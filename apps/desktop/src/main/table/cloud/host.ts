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
 * What each audience is sent is the referee's (referee.ts onlineView): the table's view, which every player
 * reads, and each player's own (their whispers, their macros), sealed with a key only they and the GM have.
 * Nothing else of the campaign leaves this computer, sealed or not.
 */
import { randomUUID } from 'node:crypto';
import type { TableChange } from '../../../shared/ipc';
import { fromBase64, keyPrint, latestEpoch, linkToken, newSecret, newSpaceKey, openHello, helloShows, recordId, sealFromOwner, sealHello, toBase64, tokenHash, type Account, type Bytes, type SpaceKeys } from '../../../shared/cloud/seal';
import { inviteLink, type OnlineCampaign, type OnlinePerson } from '../../../shared/table/online';
import { tableMessage } from '../../../shared/table/protocol';
import type { TablePerson } from '../../../shared/table/online';
import { isTableMessage, type TableIntent } from '../../../shared/table/protocol';
import { judgeOnline, leftCampaign, leftSheet, onlineView, renamed, TABLE_AUDIENCE } from '../referee';
import { applyChanges, type VaultFile } from '../transport';
import { openRoster, rosterPrint, sealRoster, type Roster, type RosterEntry } from './roster';
import { linkKeys, newPlayerKey, newRefereeKey, openFile, openKeys, openLiveFrame, openSigned, sealCard, sealLiveFrame, sealOwn, sealPlayerKey, sealRefereeKey, sealRefereeRow, sealRefereeState, sealSigned } from './sealing';
import { BATCH_MOST, CloudError, measureClock, REFEREE_AUDIENCE, type RecordPut, type TableChannel, type TableServer } from './server';
import { committed, readLedger, type HeldRow, type PlayRow } from './ledger';
import { campaignRecords } from './own';
import { AWAY_AFTER, CAPS, Counts, fitsLive, FRAME_MOST, framed, FRESH, isLiveFrame, paced, RECENT_MOST } from './live';
import { bytesFit, FILE_MOST, mediaIn, mediaKind, type MediaKind, type TableRoom } from '../../../shared/table/media';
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
  people: Record<string, { key: string; sign: string; name: string; own: string; at?: number; cogm?: boolean }>;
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
};

/** What of a HostState goes to the GM's other computers with the referee's state (not which computer this is). */
type Shared = Omit<HostState, 'computer' | 'term'>;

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
/** How many of one player's intents wait for one that's missing, and how many verdicts are remembered to answer again. */
const WAITING_MOST = 100;
const VERDICTS_KEPT = 50;
/** How many of one player's computers' streams are remembered at once (each start of Ballad is a new one). */
const STREAMS_MOST = 8;
/** What one player may send in a while. */
const PLAYER_WINDOW = 5000;
const PLAYER_IN_WINDOW = 200;

/** A record published, by audience and key (`<collection>/<id>`, or one of the GM's words: ROSTER, PLAYER_KEY). */
type Sent = { rid: string; version: number; json: string };
const ROSTER = '\u0000roster';
const PLAYER_KEY = '\u0000key';
export const HERE_EVERY = 10_000;

const keyOf = (c: { collection: string; id: string }) => `${c.collection}/${c.id}`;
/** Something to write with what's published: a record of an audience's, or the referee's own (a play row, a key's copy). */
type Put = RecordPut & { key: string; json: string; change?: TableChange; row?: PlayRow; copy?: { u: string; e: number } };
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
  return {
    ...mine,
    invites: { ...(typeof theirs.invites === 'object' ? theirs.invites : {}), ...mine.invites },
    // (Who was let in, with their keys, as the last computer to run the table had them: it's the newer.)
    people: { ...mine.people, ...(typeof theirs.people === 'object' ? theirs.people : {}) },
    ...(files ? { files } : {}),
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
  private readonly presence = new Map<string, Map<string, { at: number; watching: boolean }>>();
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
          read: (kind, name) => media.read(kind, name),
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
    await this.upkeep().catch(() => {});
    await this.publish().catch(() => this.later());
    this.beat();
    this.beating = setInterval(() => this.beat(), HERE_EVERY);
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
    if (this.closed || this.role === 'referee' || this.taking || !(this.deps.takeOverQuiet?.() ?? false)) return;
    const after = this.deps.quietAfter ?? (this.deps.gm ? CAPS.coGmQuiet : CAPS.quiet);
    if (this.now() - this.heard < after) return;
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
    this.rks = l.keys;
    this.re = l.re;
    this.rows = l.rows;
    this.copies = l.copies;
    if (l.state) this.state = mergeShared(this.state, l.state as Partial<Shared>);
    this.state = { ...this.state, played: Math.max(l.played, 0) };
    this.deps.keep(this.state);
    this.restore(apply || this.role !== 'referee');
  }

  /**
   * The campaign here made what the table's last whole write says: each record the table has, as it has it. `all`: a
   * record of the campaign here that the table never had goes too (this computer applied it and lost the table before
   * writing it: thrown away, so nothing applied but unpublished stays on the wrong computer).
   */
  private restore(apply: boolean, all = false) {
    if (!apply || !this.records || !this.rows.size) return;
    const played = this.state.played ?? 0;
    const here = campaignRecords(this.records, [this.worldId]);
    const out: TableChange[] = [];
    const local = (k: string) => {
      const [collection, ...rest] = k.split('/');
      return { collection: collection!, id: rest.join('/') };
    };
    for (const [k, row] of this.rows) {
      const want = committed(row, played);
      const record = want === undefined || want === null ? null : renamed(want, this.me, this.deps.local);
      const now = here.get(k)?.record ?? null;
      if (JSON.stringify(now) === JSON.stringify(record) || (record === null && now === null)) continue;
      out.push({ ...local(k), record });
    }
    if (all) for (const [k, c] of here) if (!this.rows.has(k) && c.record) out.push({ ...local(k), record: null });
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
    await this.loadLedger(false).catch(() => {});
    this.restore(true, true);
  }

  /** On the table's channel: who's there changed, a player's intent, a player asking for what they missed, a player saying they're here. Dropped, joined again. */
  private listen() {
    const channel = framed(paced(this.deps.server.channel(this.space)), () => this.now());
    this.channel = channel;
    channel.join(
      (m) => {
        if (m.event === 'people') void this.upkeep().catch(() => {});
        else if (m.event === 'referee') void this.inLine(() => this.refereeChanged());
        else if (m.event === 'here') void this.hearHere(m.payload);
        else if (m.event === 'records' && this.role !== 'referee') this.follow();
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
      const data = (await openLiveFrame(payload, this.keys, this.space, 'here', sign).catch(() => undefined)) as { at?: unknown } | undefined;
      if (data && typeof data.at === 'number' && Math.abs(this.now() - data.at) <= FRESH) {
        this.heard = this.now();
        return;
      }
    }
  }

  /** Waiting: what the table's computer wrote, taken in a moment later (this computer shows the campaign as the table has it). */
  private follow() {
    if (this.following || this.closed) return;
    this.following = setTimeout(() => {
      this.following = null;
      if (this.role !== 'referee') void this.inLine(() => this.loadLedger(false, true)).catch(() => {});
    }, 1000);
    this.following.unref?.();
  }
  private following: ReturnType<typeof setTimeout> | null = null;

  /** The server's time against this computer's (the music's clock). */
  private async measure() {
    const offset = await measureClock(this.deps.server).catch(() => null);
    if (offset !== null) this.offset = offset;
  }

  private async loadKeys() {
    this.keys = await openKeys(this.deps.account, this.space, await this.deps.server.keys(this.space), this.gmPublic());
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

  /** A record's id at the table: the key kept with the state (so the GM's computers and a Co-GM's work out the same), or the table's first. */
  private rid = (key: string) => (this.state.ids ? recordId(new Map([[1, fromBase64(this.state.ids)!]]), this.space, key) : recordId(this.keys, this.space, key));
  private audienceKeys(audience: string): SpaceKeys {
    if (audience === 'table') return this.keys;
    const own = this.state.people[audience]?.own;
    return new Map([[1, fromBase64(own ?? '')!]]);
  }
  private epoch = () => latestEpoch(this.keys);

  /** The campaign changed on this computer: published a moment later. */
  changed(changes: TableChange[]) {
    if (this.closed || !this.records) return;
    applyChanges(this.records, JSON.parse(JSON.stringify(changes)) as TableChange[]);
    // (The GM took an online player out of the campaign, or put one back: who's at the table is looked at again.)
    if (changes.some((c) => c.collection === 'worlds' && c.id === this.worldId)) void this.upkeep().catch(() => {});
    this.soon();
  }

  /** Published a moment later. */
  private soon() {
    if (this.closed || this.timer || this.role !== 'referee') return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.publish().catch(() => this.later());
    }, 120);
    this.timer.unref?.();
  }

  /** Publishing didn't go through (the cloud out of reach, a new key): tried again in a while; what's changed since goes with it. */
  private later() {
    if (this.closed || this.retry || this.role !== 'referee') return;
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.publish().catch(() => this.later());
    }, 2000);
    this.retry.unref?.();
  }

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

  /** Each audience's view with the manifests of the files it refers to (those ready: the rest a moment later). */
  private async withFiles(views: Map<string, Map<string, unknown>>, media: Map<string, Set<string>>) {
    if (!this.files) {
      // (A Co-GM's computer has none of the GM's files: the manifests published already stay as they are.)
      for (const [audience, sent] of this.sent) {
        const view = views.get(audience);
        if (view) for (const [k, x] of sent) if (k.startsWith('media/') && x.json && x.json !== 'null') view.set(k, JSON.parse(x.json) as unknown);
      }
      return;
    }
    const manifests = await this.files.manifestsFor(media);
    for (const [audience, list] of manifests) for (const [name, m] of list) views.get(audience)?.set(`media/${name}`, m);
    this.manifests = manifests;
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
      const { out: views, media } = this.views();
      await this.withFiles(views, media);
      const puts: Put[] = [];
      for (const [audience, now] of views) {
        const sent = this.sent.get(audience) ?? new Map<string, Sent>();
        this.sent.set(audience, sent);
        const keys = this.audienceKeys(audience);
        const place = async (key: string) => ({ space: this.space, id: sent.get(key)?.rid ?? (await this.rid(`${audience}/${key}`)), epoch: audience === 'table' ? this.epoch() : 1 });
        // Their own key comes first, sealed to them (so they can open what follows).
        if (audience !== 'table' && (!sent.has(PLAYER_KEY) || all) && this.gmsOwn) {
          const p = this.state.people[audience]!;
          const sealed = await sealPlayerKey(this.deps.account, fromBase64(p.own)!, fromBase64(p.key)!, this.space, audience);
          const at = { ...(await place(PLAYER_KEY)), epoch: this.epoch() };
          puts.push({ audience, id: at.id, base: sent.get(PLAYER_KEY)?.version ?? 0, key: PLAYER_KEY, json: '', sealed: await sealSigned(this.deps.account, this.keys, at, audience, { type: 'player-key', sealed: toBase64(sealed) }) });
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
      if (this.roster && (all || this.rosterSent !== rosterPrint(this.roster.epoch, this.roster.members) + this.roster.n)) {
        const sent = this.sent.get('table')!;
        const id = sent.get(ROSTER)?.rid ?? (await this.rid(ROSTER));
        puts.unshift({ audience: 'table', id, base: sent.get(ROSTER)?.version ?? 0, key: ROSTER, json: '', sealed: await sealRoster(this.deps.account, this.space, this.keys, this.roster) });
        this.rosterSent = rosterPrint(this.roster.epoch, this.roster.members) + this.roster.n;
      }
      // What's taken, with what's published (phase 6): kept on the server too, for the next computer to run the table.
      this.prune();
      const taken = { ...(this.state.taken ?? {}) };
      // The campaign itself, what changed of it (and what an unfinished write left to put right): the referee's records.
      const play = await this.playPuts(all);
      const withState = this.stateDirty || all || play.length > 0;
      if (!puts.length && !withState) return void (await this.answer());
      puts.push(...play);
      this.stateDirty = false;
      const writing = (this.state.played ?? 0) + 1;
      const state = this.rks.size ? await sealRefereeState(this.rks, this.re, this.space, { ...this.shared(), played: writing }) : undefined;
      const written: typeof puts = [];
      const batches = Math.max(1, Math.ceil(puts.length / BATCH_MOST));
      for (let b = 0; b < batches; b++) {
        const batch = puts.slice(b * BATCH_MOST, (b + 1) * BATCH_MOST);
        let answer;
        try {
          answer = await this.deps.server.putRecords(this.space, this.epoch(), batch.map(({ audience, id, sealed, base }) => ({ audience, id, sealed, base })), this.term, b === batches - 1 ? state : undefined);
        } catch (e) {
          this.stateDirty ||= withState;
          throw e;
        }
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
          else if (p.copy) this.copies.set(p.copy.u, { rid: p.id, version: v, e: p.copy.e });
          else this.sent.get(p.audience)!.set(p.key, { rid: p.id, version: v, json: p.json });
          if (p.audience !== REFEREE_AUDIENCE) written.push({ ...p, base: v });
        }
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
      await this.sendLive(written);
      await this.answer();
    }).then(() => this.tidy());
  }

  /**
   * The referee's records to write with what's published (ledger.ts): each record of the campaign that changed since the
   * last whole write (or all, `all`), each row an unfinished write left (put right), every row again with a new
   * referee key; and the key's copies, for the GM and each Co-GM (only the GM's computer makes them).
   */
  private async playPuts(all: boolean): Promise<Put[]> {
    if (!this.rks.size || !this.records) return [];
    const out: Put[] = [];
    const played = this.state.played ?? 0;
    const writing = played + 1;
    const now = campaignRecords(this.records, [this.worldId]);
    const keys = new Set([...now.keys(), ...this.rows.keys()]);
    for (const k of keys) {
      const record = now.get(k)?.record ?? null;
      const online = record === null ? null : renamed(record, this.deps.local, this.me);
      const row = this.rows.get(k);
      const was = row ? (committed(row, played) ?? null) : null;
      const same = JSON.stringify(was) === JSON.stringify(online);
      if (same && row && row.g <= played && !all && !this.rekey) continue;
      if (same && !row && online === null) continue;
      const id = row?.rid ?? (await this.rid(`${REFEREE_AUDIENCE}/${k}`));
      let content: PlayRow = { k, g: writing, r: online, p: was };
      let sealed = await sealRefereeRow(this.rks, this.re, this.space, id, content);
      // (Too big to keep what it was as well: what it is now, alone.)
      if (sealed.length > ROW_MOST) {
        content = { k, g: writing, r: online, np: true };
        sealed = await sealRefereeRow(this.rks, this.re, this.space, id, content);
        if (sealed.length > ROW_MOST) continue;
      }
      out.push({ audience: REFEREE_AUDIENCE, id, base: row?.version ?? 0, key: `\u0000play/${k}`, json: '', sealed, row: content });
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
    const { computer: _c, term: _t, ...rest } = this.state;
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
    await this.files.tidy(this.manifests as Map<string, Map<string, never>>, this.players(), now).catch(() => {});
  }

  /** The table's room, as the GM's Online card shows it (null: no files here, or not known yet). */
  room(): Promise<TableRoom | null> {
    return this.files ? this.files.room() : Promise.resolve(null);
  }
  private rosterSent = '';

  /** What was just written, live: one message for each audience, sealed with its key and signed, with each record's id and version. */
  private async sendLive(written: { audience: string; id: string; base: number; change?: TableChange }[]) {
    if (!this.channel) return;
    const by = new Map<string, { rid: string; version: number; change: TableChange }[]>();
    for (const w of written) if (w.change) by.set(w.audience, [...(by.get(w.audience) ?? []), { rid: w.id, version: w.base, change: w.change }]);
    for (const [audience, list] of by) {
      const data = { m: tableMessage({ type: 'records', to: audience, changes: list.map((x) => x.change) }), ver: list.map((x) => [x.rid, x.version]) };
      // (Too big to go live even in pieces: the players pull it, told that something was written. Its number isn't taken, so nobody waits for it.)
      if (!fitsLive(data)) continue;
      await this.say('view', audience, data);
    }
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
    if (audience !== 'table' && !this.state.people[audience]) return;
    const frame = await sealLiveFrame(this.deps.account, this.audienceKeys(audience), audience === 'table' ? this.epoch() : 1, this.space, event, audience, this.session, ++this.count, { ...data, at: this.now() });
    await this.channel?.send(event, frame);
  }

  private now = () => this.deps.now?.() ?? Date.now();

  /** Says the GM is here (their Ballad is running), and whether their Play window is open on the table: signed and sealed with the table's key. */
  beat(): void {
    // (Only the computer that runs the table says the GM is here: the other of theirs is only watching.)
    if (this.closed || !this.channel || this.role !== 'referee') return;
    this.beaten = sealLiveFrame(this.deps.account, this.keys, this.epoch(), this.space, 'here', 'table', this.session, ++this.count, { at: this.now(), watching: this.deps.watching?.() ?? false })
      .then((frame) => this.channel?.send('here', frame, 'here'))
      .catch(() => {});
    this.deps.loop?.toGuest('here', 'table', this.session, { at: this.now(), watching: this.deps.watching?.() ?? false });
  }
  private beaten: Promise<unknown> = Promise.resolve();

  // -- A player's computer, live (phase 3) ------------------------------------

  /**
   * What a player's computer said on the channel: from somebody let in (as this computer let them in), sealed with
   * their own key (an intent, an ask) or the table's (presence), signed with their key, counted, sent lately, and not
   * too much. Then in its turn.
   */
  private fromPlayer(event: string, payload: unknown) {
    if (this.closed || !isLiveFrame(payload)) return;
    const frame = payload;
    const who = this.state.people[frame.a];
    if (!who) return;
    const now = this.now();
    const times = (this.times.get(frame.a) ?? []).filter((t) => now - t < PLAYER_WINDOW);
    if (times.length >= PLAYER_IN_WINDOW) return;
    times.push(now);
    this.times.set(frame.a, times);
    // (Waiting while another of the GM's computers runs the table: who's here is heard, nothing else is taken.)
    if (this.role !== 'referee' && event !== 'presence') return;
    void this.inLine(async () => {
      if (this.role !== 'referee' && event !== 'presence') return;
      const keys = event === 'presence' ? this.keys : this.audienceKeys(frame.a);
      if (event === 'presence' ? frame.e !== this.epoch() : frame.e !== 1) return;
      const data = (await openLiveFrame(frame, keys, this.space, event, fromBase64(who.sign)!)) as Record<string, unknown> | undefined;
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
    const theirs = this.presence.get(user) ?? new Map<string, { at: number; watching: boolean }>();
    this.presence.set(user, theirs);
    if (data.left === true) theirs.delete(session);
    else theirs.set(session, { at: this.now(), watching: data.watching === true });
    // (Computers not heard from in a long while: forgotten.)
    for (const [k, v] of theirs) if (this.now() - v.at > 10 * AWAY_AFTER) theirs.delete(k);
    const after = this.personNow(user);
    if (before.here !== after.here || before.watching !== after.watching || before.computers !== after.computers) this.deps.told?.();
  }

  /** Whether a player is here (any computer of theirs said so lately), watching (any one's Play window), on how many computers. */
  private personNow(user: string): { here: boolean; watching: boolean; computers: number } {
    const now = this.now();
    const fresh = [...(this.presence.get(user)?.values() ?? [])].filter((p) => now - p.at < AWAY_AFTER);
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
    if (data.files && typeof data.files === 'object' && !Array.isArray(data.files)) for (const [name, f] of Object.entries(data.files as Record<string, unknown>).slice(0, 20)) if (mediaKind(name) === 'maps' && isPlayerFile(f)) files[name] = f;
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
      const corrections = this.judgeIntent(next.m);
      const kept = this.verdicts.get(stream) ?? new Map<number, TableChange[]>();
      kept.set(next.q, corrections);
      for (const k of [...kept.keys()]) if (k <= next.q - VERDICTS_KEPT) kept.delete(k);
      this.verdicts.set(stream, kept);
      this.verdict(user, stream, next.q);
    }
    this.soon();
  }

  /** An intent that came as a sealed file at the table (phase 6: too big to go live): fetched, opened with the key it came with, checked, and deleted. */
  private async bigIntent(user: string, big: unknown): Promise<unknown> {
    if (!isPlayerFile(big) || big.n > BIG_INTENT_MOST) return undefined;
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
    const shown = mediaIn(sent.m.changes.filter((c) => c.collection === 'pcs' || c.collection === 'tokens').map((c) => c.record));
    for (const [name, f] of Object.entries(sent.files)) {
      if (!shown.has(name)) continue;
      try {
        if (await (media.has?.('maps', name) ?? Promise.resolve(false))) continue;
        const sealed = await this.deps.server.getFile(this.space, { audience: user, name: f.o });
        const bytes = sealed && sealed.length <= FILE_MOST + 4096 ? await openFile(fromBase64(f.k)!, sealed, this.space, f.o) : null;
        if (!bytes || bytes.length !== f.n || sha(bytes) !== f.h || !bytesFit(name, bytes)) continue;
        await media.write('maps', name, bytes);
        // (Taken: the player's copy at the table goes; the table gets the GM's, as any of theirs.)
        await this.deps.server.deleteFiles(this.space, [{ audience: user, name: f.o }]).catch(() => {});
        this.files?.forget(user, f.o);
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
  private judgeIntent(sent: TableIntent): TableChange[] {
    if (!this.records) return [];
    // (Online the GM goes by their Monospace account; here, by their own.)
    const m = renamed(sent, this.me, this.deps.local);
    if (m.type === 'act' || m.ownerId !== this.deps.local) return [];
    let changes: TableChange[] = [];
    let corrections: TableChange[] = [];
    if (m.type === 'changes') ({ taken: changes, corrections } = judgeOnline(m, this.records, this.worldId));
    else if (m.type === 'leaveCampaign' && m.worldId === this.worldId) changes = leftCampaign(m, this.records)?.changes ?? [];
    else if (m.type === 'leaveSheet' && m.worldId === this.worldId) changes = leftSheet(m, this.records) ?? [];
    // (An email invite answered isn't one of a campaign online: those stay the one-computer table's.)
    if (changes.length) {
      const copy = JSON.parse(JSON.stringify(changes)) as TableChange[];
      this.deps.mine(copy);
      this.deps.show?.(copy);
      this.changed(changes);
    }
    return renamed(corrections, this.deps.local, this.me);
  }

  /**
   * A player's intent is answered (taken, up to its number, or taken already): owed until what's taken is kept on the
   * server (with what's published next), then the verdict (`answer`) says which are taken, all up to the last kept,
   * with the truth for one that wasn't taken as sent.
   */
  private verdict(user: string, stream: string, q: number) {
    const owed = this.owedVerdicts.get(stream) ?? { user, qs: new Set<number>() };
    owed.qs.add(q);
    this.owedVerdicts.set(stream, owed);
    this.soon();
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
      const body = { q: kept, st: t.st, c };
      // (The truth too big to go live: the player's computer shows what it has of the table for those, which is it.)
      await this.say('verdict', owed.user, fitsLive(body) ? body : { q: kept, st: t.st, c: [], more: true });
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
    const card = { world: this.worldId, campaign, gm: { user: this.me, name: this.deps.name, key: toBase64(this.deps.account.publicKey), sign: toBase64(this.deps.account.signPublic) } };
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
   */
  upkeep(): Promise<void> {
    return this.inLine(async () => {
      // (A Co-GM's computer lets nobody in and changes no key: that waits for the GM's.)
      if (this.closed || this.role !== 'referee' || !this.gmsOwn) return;
      const members = await this.deps.server.members(this.space);
      const world = this.records?.worlds?.[this.worldId];
      const inCampaign = new Set((world?.tabletop?.members ?? []).map((m) => m.accountId));
      let people = { ...this.state.people };
      const added: { user: string; name: string }[] = [];
      this.waiting.clear();
      for (const m of members) {
        if (m.role !== 'player') continue;
        if (!m.admitted) {
          const hello = m.hello ? await this.newcomer(m.user, m.hello) : null;
          if (!hello) continue;
          // Let in: the key in use, sealed from the GM to them.
          const epoch = this.epoch();
          const answer = await this.deps.server.admit(this.space, m.user, epoch, await sealFromOwner(this.deps.account, this.keys.get(epoch)!, hello.publicKey, this.space, epoch, m.user), this.term);
          if (answer === 'referee_changed') return this.become('standby');
          if (answer !== 'ok') {
            await this.loadKeys();
            continue;
          }
          people = { ...people, [m.user]: { key: toBase64(hello.publicKey), sign: toBase64(hello.signPublic), name: hello.name, own: toBase64(newPlayerKey()), at: this.now() } };
          added.push({ user: m.user, name: hello.name });
        }
      }
      const admitted = new Set(members.filter((m) => m.admitted && m.role === 'player').map((m) => m.user));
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
        for (const a of back) inCampaign.add(a.user);
      }
      for (const u of inCampaign) this.seenIn.add(u);
      // Taken out of the campaign by the GM: off the table.
      let gone = false;
      for (const user of [...admitted]) {
        if (inCampaign.has(user) || added.some((a) => a.user === user)) continue;
        if (people[user] && !inCampaign.has(user)) {
          await this.deps.server.removeMember(this.space, user);
          admitted.delete(user);
          gone = true;
        }
      }
      // Left the table, or taken off it: not on the list any more.
      for (const user of Object.keys(people)) {
        if (admitted.has(user)) continue;
        const { [user]: _left, ...rest } = people;
        people = rest;
        this.sent.delete(user);
        gone = true;
      }
      // Who's Co-GM, as the server has it (the GM names them: setCoGm).
      const cogm = new Set(members.filter((m) => m.cogm).map((m) => m.user));
      for (const [user, p] of Object.entries(people)) if (Boolean(p.cogm) !== cogm.has(user)) people = { ...people, [user]: { ...p, ...(cogm.has(user) ? { cogm: true } : {}), ...(!cogm.has(user) ? { cogm: undefined } : {}) } };
      for (const p of Object.values(people)) if (!p.cogm) delete p.cogm;
      const cogmsChanged = JSON.stringify(Object.keys(people).filter((u) => people[u]!.cogm)) !== JSON.stringify(Object.keys(this.state.people).filter((u) => this.state.people[u]!.cogm));
      if (JSON.stringify(people) !== JSON.stringify(this.state.people)) this.stateDirty = true;
      this.state = { ...this.state, people };
      this.deps.keep(this.state);
      if (cogmsChanged) this.keyCopies();
      if (gone) await this.newKey();
      await this.signRoster();
      this.deps.told?.();
    }).then(() => (this.dirtyAfterUpkeep ? this.publish(this.dirtyAfterUpkeep === 'all') : this.stateDirty ? this.soon() : undefined)).finally(() => (this.dirtyAfterUpkeep = null));
  }
  private dirtyAfterUpkeep: 'all' | 'some' | null = null;

  /** A newcomer's hello, if it shows one of this computer's invites: its name and keys. */
  private async newcomer(user: string, sealed: Bytes) {
    for (const secret of Object.values(this.state.invites)) {
      const hello = await openHello(sealed, await linkKeys(secret), this.space, user);
      if (hello && (await helloShows(hello, this.space, user, secret))) {
        this.waiting.set(user, hello.name);
        return hello;
      }
    }
    return null;
  }

  /** A new key for the table (somebody's gone): sealed from the GM to everyone still let in, and everything published again with it. */
  private async newKey() {
    for (let i = 0; i < 3; i++) {
      const epoch = this.epoch();
      const next = newSpaceKey();
      const members = await this.deps.server.members(this.space);
      const to = await Promise.all(
        members
          .filter((m) => m.admitted)
          .map(async (m) => ({ user: m.user, sealed: m.user === this.me ? await sealOwn(this.deps.account, next, this.space, epoch + 1) : this.state.people[m.user] ? await sealFromOwner(this.deps.account, next, fromBase64(this.state.people[m.user]!.key)!, this.space, epoch + 1, m.user) : null })),
      );
      // (Somebody let in this computer doesn't know: taken off first.)
      const unknown = to.filter((t) => !t.sealed);
      for (const u of unknown) await this.deps.server.removeMember(this.space, u.user);
      const answer = await this.deps.server.rotateKey(this.space, epoch, to.filter((t) => t.sealed) as { user: string; sealed: Bytes }[], this.term);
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

  /** Who's at the table, for the key in use: the GM and the players let in, as this computer took them from their hellos. */
  private async signRoster() {
    const members: RosterEntry[] = [{ user: this.me, key: toBase64(this.deps.account.publicKey), sign: toBase64(this.deps.account.signPublic), role: 'gm', name: this.deps.name }, ...Object.entries(this.state.people).map(([user, p]) => ({ user, key: p.key, sign: p.sign, role: 'player' as const, name: p.name, ...(p.cogm ? { cogm: true } : {}) }))];
    const epoch = this.epoch();
    const was = this.roster;
    if (was && was.epoch === epoch && rosterPrint(epoch, was.members) === rosterPrint(epoch, members)) return;
    this.roster = { epoch, n: was && was.epoch === epoch ? was.n + 1 : 1, members };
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
      this.deps.keep(this.state);
      this.stateDirty = true;
      this.keyCopies();
      await this.signRoster();
      this.dirtyAfterUpkeep = null;
    });
    await this.publish();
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
  status(): Pick<OnlineCampaign, 'people' | 'invites' | 'standby'> {
    const at = new Map(this.people().map((p) => [p.user, p]));
    const people: OnlinePerson[] = [...Object.entries(this.state.people).map(([user, p]) => ({ user, name: p.name, state: 'in' as const, here: at.get(user)?.here ?? false, watching: at.get(user)?.watching ?? false, ...(p.cogm ? { cogm: true } : {}) })), ...[...this.waiting].filter(([u]) => !this.state.people[u]).map(([user, name]) => ({ user, name, state: 'waiting' as const }))];
    return { people, invites: Object.keys(this.state.invites).length || this.inviteCount, standby: this.role !== 'referee' };
  }

  /** Stops (signed out, the app closing): nothing more is sent. The table stays: players see the last published state. */
  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.retry) clearTimeout(this.retry);
    if (this.beating) clearInterval(this.beating);
    if (this.quietTimer) clearInterval(this.quietTimer);
    if (this.following) clearTimeout(this.following);
    this.files?.close();
    this.channel?.leave();
    this.channel = null;
  }

  /** Takes the campaign offline: its table goes, with everything published, for everyone. */
  async stop(): Promise<void> {
    this.close();
    // Its files first (the database can't delete them; if this can't either, the suite's nightly function does).
    await this.files?.deleteAll().catch(() => {});
    await this.deps.server.deleteSpace(this.space);
    this.deps.keep(null);
  }
}
