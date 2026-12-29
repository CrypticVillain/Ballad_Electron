/**
 * guest.ts — a player's computer at a campaign online (docs/shared-table.md,
 * phase 2: watching). It joins with an invite link (whose campaign it is, the
 * GM's signed card says), waits until the GM's computer lets it in, then
 * takes what the GM's computer publishes for the table and for this player:
 * the records it missed (catching up from where it was), and live, as it
 * happens. No Electron in it (main/table/online.ts runs it).
 *
 * Nothing is taken on trust (Libretto's live.ts and check.ts are the
 * pattern): a record or a live message counts only if it opens with the
 * table's key (or this player's own) and is signed by the GM key the invite
 * named; who's at the table is the list the GM signed (roster.ts); a live
 * message is taken once (its count goes up), only if it was sent lately, and
 * only so many in a while, each no bigger than a cap; every change is checked
 * for its shape (shared/table/check.ts) before Play's window sees it.
 *
 * What it has is kept on this computer (main/table/online.ts), so between
 * sessions, and while the GM's computer isn't running, a player still sees the
 * table as the GM last left it.
 *
 * Playing (phase 3): what the player's window would change goes to the GM's
 * computer as an intent (`intend`), live: numbered in this computer's stream,
 * sealed with this player's own key and signed by them, and kept (the outbox,
 * with what this computer keeps) until the GM's computer's verdict says it's
 * taken; sent again when the GM's computer comes back or this one reconnects,
 * or dropped, with a note, once it's too old to mean what it meant. The
 * verdict carries the truth for what wasn't taken as sent, which Play's window
 * shows. What goes live from the GM is numbered for each audience: taken in
 * order, and what's missing asked for again (or, if it doesn't come, caught up
 * from the published records). Every few seconds it says it's at the table
 * (presence, signed), and hears who else is; and it measures the server's
 * clock, for the music.
 *
 * Maps and music (phase 4): what the GM's computer says of each file the
 * view refers to (a manifest, one of the records) is never shown to Play's
 * window; the file itself is fetched, checked and kept beside this account's
 * vault (files.ts GuestFiles), and Play's window waits for it (`file`).
 *
 * Hardening (phase 6): the channel's frames (live.ts framed: a big message in
 * pieces); an intent too big even so goes as a sealed file at the table, its
 * key in the intent; the player's own pictures an intent shows (a brought
 * character's portrait, their token's picture) go sealed to their folder at
 * the table for the GM's computer, which takes them in; presence is this
 * computer's, by its session (a player on two computers is one person, gone
 * only when both are); a Dyson Logos map comes from its catalog address when
 * it can (else the GM's computer is asked to upload it); the table's files
 * go from this computer when it's off the table, and when no view has shown
 * them for a month.
 *
 * A lighter table (phase 10): what this computer says to the table's computer
 * (an intent, an ask, a want) goes on the referees' topic, which only the
 * computers that may run the table hear; what's for this player alone comes on
 * their own topic (server.ts). "I'm here" goes every 30 s (and at once when
 * this computer joins, when Play's window opens or closes, when the table's
 * computer starts again, and in answer to a computer that just joined).
 *
 * Phase 9: a Co-GM counts as one only while the GM's grant for them hasn't
 * run out (roster.ts GRANT_FOR, by this computer's clock), and nothing older
 * than the list the invite named is taken (sealing.ts Card.floor), whatever
 * the server shows.
 */
import { randomUUID } from 'node:crypto';
import type { TableChange } from '../../../shared/ipc';
import { fromBase64, latestEpoch, linkToken, sealHello, toBase64, type Account, type Bytes, type SpaceKeys } from '../../../shared/cloud/seal';
import { changeHolds, viewHolds } from '../../../shared/table/check';
import { inviteParts, REFUSED_NOTE, STALE_NOTE, type JoinedCampaign, type JoinOffer, type TablePerson } from '../../../shared/table/online';
import type { TableIntent } from '../../../shared/table/protocol';
import { renamed } from '../referee';
import type { VaultFile } from '../transport';
import { AWAY_AFTER, CAPS, Counts, fitsLive, FRESH, IDLE_AWAY_AFTER, IDLE_EVERY, IN_WINDOW, isLiveFrame, PLAYER_AWAY_AFTER, PRESENCE_EVERY, ROLL, Roll, WAKE_WAIT, WINDOW, framed, paced } from './live';
import { grantFresh, grantHolds, notBefore, openRoster, replaces, type GmPlace, type Roster } from './roster';
import { fileKey, fileName, linkKeys, openCard, openKeys, openLiveFrame, openPlayerKey, openSigned, sealFile, sealLiveFrame, type Card } from './sealing';
import { CloudError, GM_TOPIC, measureClock, type TableChannel, type TableServer } from './server';
import { FILE_WAIT, GuestFiles, sha, type FileStore, type FileWhere } from './files';
import { bytesFit, mediaIn, mediaKind, type MediaKind } from '../../../shared/table/media';

export { AWAY_AFTER } from './live';

/** A file this computer put at the table for the GM's (phase 6): its object there, its key (base64), its hash and size. */
export type Upload = { o: string; k: string; h: string; n: number };
/**
 * An intent waiting for the GM's computer's verdict: its number, what it is (ids as online), when it was made; the
 * player's own pictures it shows, put at the table for the GM's computer (phase 6), and, too big to go live, the
 * sealed file it went as.
 */
export type Outgoing = { q: number; m: TableIntent; made: number; files?: Record<string, Upload>; big?: Upload };
/** Whether a later intent says all an earlier, unsent one does, of the same things, as they are now (a token dragged on). */
function coalesces(was: TableIntent, now: TableIntent): boolean {
  if (was.type !== 'changes' || now.type !== 'changes' || was.changes.length !== now.changes.length) return false;
  const keys = (m: typeof was) => m.changes.map((c) => `${c.collection}/${c.id}`).sort().join('|');
  return was.changes.every((c) => COALESCED.has(c.collection) && c.record !== null) && now.changes.every((c) => c.record !== null) && keys(was) === keys(now as typeof was);
}

/** The biggest intent that goes as a file (host.ts takes no bigger). */
const BIG_MOST = 16 * 1024 * 1024;

/** What a player's computer keeps of a campaign online. */
export type GuestState = {
  space: string;
  invite: string;
  card: Card;
  state: JoinedCampaign['state'];
  /** Where the last pull ended. */
  cursor: unknown;
  /** What it has: each record by audience and id, at its version. */
  records: Record<string, { version: number; change: TableChange | null }>;
  /** This player's own key (base64), once the GM's computer has sent it. */
  own: string | null;
  roster: Roster | null;
  /**
   * The newest of the GM's own lists this computer has seen (by the GM's signature on it, or on a grant from it): a
   * Co-GM's list or key counts only by a grant that isn't older (roster.ts). And the grants a key was taken by
   * already: a key this computer holds stays held when the GM's next list comes.
   */
  floor?: GmPlace | null;
  granted?: string[];
  /** When the GM's computer was last heard from (ms). */
  seen: number | null;
  /** This computer's stream of intents (a new one each time it joins), the last number given, and those not yet taken. */
  stream?: string;
  q?: number;
  outbox?: Outgoing[];
  /** A character of this player's to bring to the campaign once they're let in (phase 5: Bring A Character), or none. */
  bring?: string | null;
  /** The player's own pictures put at the table for the GM's computer (phase 6), by name. */
  uploads?: Record<string, Upload>;
  /** When each of the table's files kept here was last in a view (phase 6: one not for a month goes). */
  fileSeen?: Record<string, number>;
};

export type GuestDeps = {
  server: TableServer;
  account: Account;
  /** Your name, as the table sees it. */
  name: string;
  /** The local account open (records for "you" online are this account's here). */
  local: string;
  keep(state: GuestState | null): void;
  /** Changes to the campaign (as this account here sees them), for Play's window. */
  show(changes: TableChange[]): void;
  /** The truth for what the table didn't take as this player's window sent it, for that window (without it: `show`). */
  correct?(changes: TableChange[]): void;
  /** Something the windows show changed (let in, the GM came or went, who's at the table, connected or not). */
  told?(): void;
  /** Something to say in Play's window (an intent too old to send). */
  note?(text: string): void;
  /** Whether Play's window is open on this campaign (the player's watching it). */
  watching?(): boolean;
  /** Where this computer keeps the table's files (phase 4). Without it, none are fetched. */
  store?: FileStore;
  /** The player's own pictures, beside their vault (phase 6: a brought character's portrait goes to the GM's computer from here). */
  ownMedia?: { read(kind: MediaKind, name: string): Promise<Uint8Array | null> };
  now?(): number;
  /**
   * A Co-GM's computer running the table beside this player's (the channel never brings back what this computer sent):
   * an intent handed to it here (true: taken over there; false: it doesn't run the table now).
   */
  loop?: { toHost(body: Record<string, unknown>): boolean; /** Whether it runs the table now. */ runs?(): boolean };
};

/** What a player's window sends that's theirs to move again and again (a token dragged): what's not yet sent goes as where it is now. */
const COALESCED = new Set(['tokens', 'marks', 'templates']);
/** What a player may say with nobody running the table (needs no ruling): a new chat line, roll or emote, to everyone. */
const OPEN_KINDS = new Set(['chat', 'roll', 'emote']);

const POLL_EVERY = 4000;
/** "I'm here" isn't said again for the table's computer starting if it was said this lately; and so many answers a minute to computers that just joined. */
const HELLO_GAP = 5000;
/** A computer that just joined says so a second time this long after. */
const HELLO_AGAIN = 6000;
const HELLOS_A_MINUTE = 12;
/** An intent not answered for this long is sent again (the GM's computer takes each once); one older than STALE_AFTER isn't sent at all. */
const RESEND_AFTER = 5000;
export const STALE_AFTER = 10 * 60_000;
/** What's missing of what went live, waited for (asked for again) this long before catching up from the records instead. */
const GAP_WAIT = 2000;

/** What an invite link offers (before joining): whose campaign, and what you are at it. */
export async function peekInvite(server: TableServer, text: unknown): Promise<{ offer: JoinOffer; card: Card; token: string; secret: string; space: string; invite: string }> {
  const parts = inviteParts(text);
  if (!parts) throw new CloudError('other', 'That isn’t an invite link.');
  const token = await linkToken(parts.secret);
  const peek = await server.peekInvite(token);
  if (!peek) throw new CloudError('gone', 'This invite has stopped working.');
  const card = await openCard(peek.card, parts.secret, peek.space, peek.invite, parts.print, peek.owner);
  // (The card has to be the GM's, signed with the key the link names: anything else isn't an invite Ballad made.)
  if (!card) throw new CloudError('gone', 'This invite has stopped working.');
  return { offer: { gm: card.gm.name, campaign: card.campaign, mine: peek.mine }, card, token, secret: parts.secret, space: peek.space, invite: peek.invite };
}

export class TableGuest {
  private keys: SpaceKeys = new Map();
  private channel: TableChannel | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  private line: Promise<unknown> = Promise.resolve();
  private readonly counts = new Counts();
  private times: number[] = [];
  private closed = false;
  private pulling = false;
  /** This computer's session on the channel (its frames' counts go up within it), and how many it has sent. */
  private readonly session = randomUUID();
  private count = 0;
  /** Whether it reaches the table now (the server, and the channel). */
  connected = false;
  /** The server's time minus this computer's (ms). */
  offset = 0;
  /** The GM's computer's session last heard (a new one: it started again), whether their Play window is on the table. */
  private gmSession: string | null = null;
  private gmWatching = false;
  /** Whether the table's computer last said the table is idle (nobody's Play window on it, phase 11: it says it's here rarely). */
  private gmIdle = false;
  /** The table's computer said its Ballad was quitting, and nothing has been heard from one since. */
  private gmLeft = false;
  /** What went live to each audience: the last number taken (in the GM's session), and what came early, waiting for what's missing. */
  private readonly expect = new Map<string, { f: string; s: number }>();
  private readonly early = new Map<string, Map<number, { event: string; data: Record<string, unknown> }>>();
  private readonly gaps = new Map<string, ReturnType<typeof setTimeout>>();
  /** When each intent was last sent. */
  private readonly sentAt = new Map<number, number>();
  private going: Promise<unknown> = Promise.resolve();
  /** Who else is at the table: when each of each player's computers (by its session) last said so (this computer's clock), and whether it's watching. */
  private readonly presence = new Map<string, Map<string, { at: number; watching: boolean; idle?: boolean }>>();
  private presenceBeat: ReturnType<typeof setInterval> | null = null;
  /** Who's connected, as the server says (a computer that crashed says nothing itself). */
  private readonly roll = new Roll(() => this.now(), () => !this.closed && this.deps.told?.());
  /** The table's files on this computer (phase 4), if it keeps them. */
  readonly files: GuestFiles | null;
  private filesChanged = true;

  constructor(
    private readonly deps: GuestDeps,
    public state: GuestState,
  ) {
    state.stream ??= randomUUID();
    state.q ??= 0;
    state.outbox ??= [];
    state.fileSeen ??= {};
    // (The newest of the GM's lists when the invite was made, as its card says: nothing older counts, from the start.)
    if (!state.floor && state.card.floor) state.floor = { e: state.card.floor.e, n: state.card.floor.n };
    this.files = deps.store
      ? new GuestFiles({
          server: deps.server,
          space: () => this.space,
          store: deps.store,
          told: deps.told,
          want: (name) => void this.want(name),
          get seen() {
            return state.fileSeen!;
          },
          keep: () => this.keep(),
          now: () => this.now(),
        })
      : null;
  }

  get space() {
    return this.state.space;
  }
  get worldId() {
    return this.state.card.world;
  }
  get gm() {
    return this.state.card.gm;
  }
  private now = () => this.deps.now?.() ?? Date.now();
  private gmSign = (): Bytes => fromBase64(this.gm.sign)!;
  /**
   * Whether somebody is a Co-GM now: the list held names them, with the GM's grant for them, and that grant hasn't run
   * out (roster.ts GRANT_FOR: the GM's computer signs again whenever it's at the table).
   */
  private coGmNow(user: string): boolean {
    const r = this.state.roster;
    return Boolean(r?.members.some((m) => m.user === user && m.role === 'player' && m.cogm)) && grantFresh(r!.grants?.[user], this.now());
  }
  /** Who may sign what the table publishes: the GM, and each Co-GM the GM's roster names (one may run the table). */
  private signers = (): Bytes[] => [this.gmSign(), ...(this.state.roster?.members ?? []).flatMap((m) => (this.coGmNow(m.user) ? [fromBase64(m.sign)!] : []))];
  private async openAny(sealed: Uint8Array, keys: SpaceKeys, place: { space: string; id: string; epoch: number }, audience: string): Promise<unknown> {
    for (const sign of this.signers()) {
      const said = await openSigned(sealed, keys, place, audience, sign);
      if (said !== undefined) return said;
    }
    return undefined;
  }
  /** Whether this player is a Co-GM (the GM's roster says so, by a grant that hasn't run out). */
  get cogm(): boolean {
    return this.coGmNow(this.deps.account.userId);
  }
  private keep() {
    this.deps.keep(this.state);
  }

  /** Joins with an invite link: a player waiting to be let in, with a hello that shows the link (the GM's computer lets you in by it). */
  static async join(deps: GuestDeps, text: unknown): Promise<TableGuest> {
    const { card, token, secret, space, invite, offer } = await peekInvite(deps.server, text);
    if (offer.mine === 'gm') throw new CloudError('other', 'That’s your own campaign.');
    const joined = await deps.server.acceptInvite(token);
    await deps.server.sayHello(space, await sealHello(deps.account, deps.name, await linkKeys(secret), space, { id: invite, secret }));
    const guest = new TableGuest(deps, { space, invite, card, state: joined.mine === 'player' ? 'in' : 'waiting', cursor: null, records: {}, own: null, roster: null, seen: null });
    guest.keep();
    return guest;
  }

  private inLine<T>(work: () => Promise<T>): Promise<T> {
    const next = this.line.then(work, work);
    this.line = next.catch(() => {});
    return next;
  }

  /** Looks for whether you're let in (waiting, every few seconds), then catches up and listens; and says you're here. */
  async connect(): Promise<void> {
    this.syncFiles();
    await this.check();
    this.poll = setInterval(() => {
      void this.check().catch(() => {});
      void this.flush();
    }, POLL_EVERY);
    this.poll.unref?.();
    // (Every 30 s while this computer's Play window is on the table; else only every IDLE_EVERY: nobody's waiting on it.)
    this.presenceBeat = setInterval(() => {
      if ((this.deps.watching?.() ?? false) || this.now() - this.saidAt >= IDLE_EVERY) this.sayHere();
    }, PRESENCE_EVERY);
    this.presenceBeat.unref?.();
  }

  /** Not reaching the table (the server, or the channel, dropped): the windows are told; what's sent meanwhile waits. */
  private dropped() {
    if (!this.connected) return;
    this.connected = false;
    this.deps.told?.();
  }

  /** Whether you're at the table now: let in, still waiting, or out. Let in: its keys, then what was published, then live. */
  async check(): Promise<void> {
    if (this.closed) return;
    const spaces = await this.deps.server.spaces().catch((e: unknown) => {
      if (e instanceof CloudError && e.why === 'offline') return null;
      throw e;
    });
    if (!spaces) return this.dropped();
    const row = spaces.find((s) => s.id === this.space);
    const was = this.state.state;
    this.state.state = !row ? 'out' : row.admitted ? 'in' : 'waiting';
    if (this.state.state !== was) {
      this.keep();
      this.deps.told?.();
    }
    if (this.state.state !== 'in') {
      this.channel?.leave();
      this.channel = null;
      // (Off the table, taken out or the table gone: its files go from this computer, phase 6.)
      if (this.state.state === 'out' && was !== 'out') await this.deps.store?.clear().catch(() => {});
      return;
    }
    // Back (or here for the first time): listening again, the clock measured, what was missed caught up, what waited sent.
    const back = !this.connected || !this.channel;
    if (!this.channel || (row && !this.keys.has(row.epoch))) await this.loadKeys();
    if (!this.channel) this.listen();
    this.connected = Boolean(this.channel);
    if (back) void this.measure();
    await this.pull();
    if (back && this.connected) {
      this.deps.told?.();
      // (Just joined: the others answer with their own, so who's here shows at once. Once more a little later, for
      // whoever hadn't yet the list that names this player when the first came: they couldn't tell whose it was.)
      this.sayHere(false, true);
      if (this.helloAgain) clearTimeout(this.helloAgain);
      this.helloAgain = setTimeout(() => this.sayHere(false, true), HELLO_AGAIN);
      this.helloAgain.unref?.();
      void this.flush(true);
      this.files?.again();
    }
    void this.files?.tidy().catch(() => {});
  }

  private listen() {
    // (The table's topic, and this player's own: what's for them alone. One pace for both, and for what's said to the referees.)
    const channel = framed(paced(this.deps.server.channel(this.space, { mine: true, as: this.session })), () => this.now());
    this.channel = channel;
    channel.join(
      (m) => {
        if (m.event === ROLL) this.roll.take(m.payload);
        else if (m.event === 'view' || m.event === 'here' || m.event === 'verdict' || m.event === 'presence' || m.event === 'open') this.onLive(m.event, m.payload);
        else if (m.event === 'records') void this.pull().catch(() => {});
        else if (m.event === 'people') void this.check().catch(() => {});
      },
      (live) => {
        // (Dropped: joined again by the next look.)
        if (live || this.channel !== channel) return;
        channel.leave();
        this.channel = null;
        this.dropped();
      },
    );
  }

  /** The server's time against this computer's (the music's clock). */
  private async measure() {
    const offset = await measureClock(this.deps.server).catch(() => null);
    if (offset !== null && offset !== this.offset) {
      this.offset = offset;
      this.deps.told?.();
    }
  }

  private async loadKeys() {
    this.keys = await openKeys(this.deps.account, this.space, await this.deps.server.keys(this.space), fromBase64(this.gm.key), async (c) => {
      // A key from a Co-GM's computer (it let this player in, or gave the table a new key, while the GM's was away):
      // only by the GM's grant for that Co-GM, signed with the key the invite named, and not older than the newest of
      // the GM's own lists seen here (a Co-GM named no longer hands on nothing that counts).
      if (!(await grantHolds(this.gmSign(), this.space, c, c.grant))) return false;
      const granted = (this.state.granted ??= []);
      if (granted.includes(c.grant.sig)) return true;
      if (!notBefore(c.grant, this.state.floor) || !grantFresh(c.grant, this.now())) return false;
      this.state.granted = [...granted, c.grant.sig].slice(-100);
      this.raise(c.grant);
      return true;
    });
  }
  /** One of the GM's own lists was seen (the GM's signature on it, or on a grant from it): nothing older counts from now on. */
  private raise(at: GmPlace) {
    if (this.state.floor && notBefore(this.state.floor, at)) return;
    this.state.floor = { e: at.e, n: at.n };
    this.keep();
  }

  private ownKeys(): SpaceKeys | null {
    const own = this.state.own ? fromBase64(this.state.own) : null;
    return own ? new Map([[1, own]]) : null;
  }

  /** What was published since this computer last looked, in order. */
  pull(): Promise<void> {
    if (this.pulling) return this.line.then(() => undefined);
    this.pulling = true;
    return this.inLine(async () => {
      try {
        await this.pullNow();
      } catch (e) {
        if (e instanceof CloudError && e.why === 'offline') this.dropped();
        throw e;
      } finally {
        this.pulling = false;
      }
    });
  }

  /** (In the line already.) */
  private async pullNow(): Promise<void> {
    for (let i = 0; i < 1000 && !this.closed; i++) {
      const page = await this.deps.server.pullRecords(this.space, this.state.cursor);
      const shown: TableChange[] = [];
      // (Their own key first: what's theirs alone opens with it.)
      const rows = [...page.records].sort((a, b) => Number(b.audience !== 'table') - Number(a.audience !== 'table'));
      const later: typeof rows = [];
      for (const row of rows) {
        if (row.audience !== 'table' && row.audience !== this.deps.account.userId) continue;
        const done = await this.take(row.audience, row.id, row.version, row.sealed, row.epoch, shown);
        if (!done) later.push(row);
      }
      for (const row of later) await this.take(row.audience, row.id, row.version, row.sealed, row.epoch, shown);
      this.state.cursor = page.cursor;
      this.keep();
      this.syncFiles();
      if (shown.length) this.deps.show(renamed(shown, this.deps.account.userId, this.deps.local));
      if (!page.records.length) break;
    }
  }

  /** One record, opened and checked, taken if it's newer than what's here. False: it can't be opened yet (its key hasn't come). */
  private async take(audience: string, rid: string, version: number, sealed: Bytes, epoch: number, shown: TableChange[]): Promise<boolean> {
    const at = `${audience}/${rid}`;
    if ((this.state.records[at]?.version ?? 0) >= version) return true;
    const place = (e: number) => ({ space: this.space, id: rid, epoch: e });
    const own = audience === 'table' ? null : this.ownKeys();
    // What's theirs alone opens with their own key; their key itself (and the table's view) with the table's.
    let said = own ? await this.openAny(sealed, own, place(1), audience) : undefined;
    if (said === undefined) said = await this.openAny(sealed, this.keys, place(epoch), audience);
    if (said === undefined) {
      // The GM's list of who's at the table.
      if (audience === 'table') {
        // (The GM's own, or a Co-GM's by the GM's grant: still with the GM the invite named, by their id and both keys.)
        // (Never one older than the newest of the GM's own seen here, or than the one the invite named: a server showing
        // an old list, with a Co-GM since named no longer, shows nothing that counts. A Co-GM's only by a grant not run out.)
        const roster = await openRoster(sealed, this.keys, this.space, this.gmSign(), this.state.floor, this.now());
        const gm = roster?.members.find((x) => x.role === 'gm');
        if (roster && gm?.user === this.gm.user && gm.key === this.gm.key && (!roster.gm || notBefore(roster.gm, this.state.floor)) && replaces(roster, this.state.roster)) {
          if (roster.gm) this.raise(roster.gm);
          // (Who's Co-GM may have changed: the windows are told.)
          const was = this.cogm;
          this.state.roster = roster;
          if (was !== this.cogm) this.deps.told?.();
        }
        return true;
      }
      return Boolean(own);
    }
    const m = said as { type?: unknown; sealed?: unknown; by?: unknown };
    if (m.type === 'player-key' && audience === this.deps.account.userId && typeof m.sealed === 'string') {
      // (From the GM; or from a Co-GM whose computer let this player in, as the list names them.)
      const from = typeof m.by === 'string' ? this.state.roster?.members.find((x) => x.user === m.by && this.coGmNow(x.user))?.key : this.gm.key;
      if (!from) return false;
      const key = await openPlayerKey(this.deps.account, fromBase64(from)!, fromBase64(m.sealed) ?? new Uint8Array(), this.space);
      if (key) this.state.own = toBase64(key);
      return true;
    }
    if (!viewHolds(said, audience, this.worldId) || said.changes.length !== 1) return true;
    this.apply(audience, rid, version, said.changes[0]!, shown);
    return true;
  }

  /** A record taken in (if newer than what's here), and what Play's window should show for it: this player's own over the table's. */
  private apply(audience: string, rid: string, version: number, change: TableChange, shown: TableChange[]) {
    const at = `${audience}/${rid}`;
    if ((this.state.records[at]?.version ?? 0) >= version) return;
    this.state.records[at] = { version, change };
    // (What's said of a file is for this computer, not Play's window.)
    if (change.collection === 'media') this.filesChanged = true;
    else shown.push(this.effective(change.collection, change.id));
  }

  /** The manifests this computer has (a player's own over the table's), to the files it keeps: what's missing is fetched. */
  private syncFiles() {
    if (!this.files || !this.filesChanged) return;
    this.filesChanged = false;
    const manifests = new Map<string, { audience: string; m: unknown }>();
    for (const [at, r] of Object.entries(this.state.records)) {
      if (r.change?.collection !== 'media' || !r.change.record) continue;
      const audience = at.slice(0, at.indexOf('/'));
      if (audience === 'table' && manifests.get(r.change.id)?.audience !== undefined) continue;
      manifests.set(r.change.id, { audience, m: r.change.record });
    }
    this.files.sync(manifests);
  }

  /** Where one of the table's files is, for Play's window: waiting (up to `wait` ms) while it's on its way. */
  file(name: string, wait = FILE_WAIT): Promise<FileWhere> {
    return this.files ? this.files.where(name, wait) : Promise.resolve({ where: 'none', why: 'gone' });
  }

  /** A record as this player sees it: their own audience's, or else the table's. */
  private effective(collection: string, id: string): TableChange {
    let table: TableChange | null = null;
    let own: TableChange | null = null;
    for (const [at, r] of Object.entries(this.state.records)) {
      if (r.change?.collection !== collection || r.change.id !== id) continue;
      if (at.startsWith('table/')) table = r.change;
      else own = r.change;
    }
    return { collection, id, record: (own?.record ?? null) || (table?.record ?? null) };
  }

  /**
   * What came live: from the GM (signed by the GM, sealed with the key in use for its audience), or another player
   * saying they're here (signed by them, as the roster has them, sealed with the table's key); once, lately, and not
   * too much.
   */
  private onLive(event: string, payload: unknown) {
    if (this.closed || !isLiveFrame(payload)) return;
    const frame = payload;
    const me = this.deps.account.userId;
    const fromGm = event !== 'presence' && event !== 'open';
    if (fromGm ? frame.a !== 'table' && frame.a !== me : frame.a === me) return;
    const now = this.now();
    this.times = this.times.filter((t) => now - t < WINDOW);
    if (this.times.length >= IN_WINDOW) return;
    this.times.push(now);
    void this.inLine(async () => {
      const keys = frame.a === 'table' || !fromGm ? this.keys : this.ownKeys();
      if (!keys || ((frame.a === 'table' || !fromGm) && frame.e !== latestEpoch(this.keys))) return;
      const senders = fromGm ? this.signers() : [this.signOf(frame.a)].filter((x): x is Bytes => Boolean(x));
      let data: Record<string, unknown> | undefined;
      for (const sender of senders) if ((data = (await openLiveFrame(frame, keys, this.space, event, sender)) as Record<string, unknown> | undefined)) break;
      if (!data || typeof data.at !== 'number' || Math.abs(this.now() - data.at) > FRESH) return;
      // (Taken once: its count is new, within the sender's session; one the network brought late is still taken.)
      if (!this.counts.take(`${frame.a} ${frame.f}`, frame.n)) return;
      if (event === 'open') return this.heardOpen(frame.a, data);
      if (!fromGm) return this.saw(frame.a, frame.f, data);
      this.fromReferee(event, frame.a, frame.f, data);
    });
  }

  /** What the computer running the table said (over the channel, or handed over by a Co-GM's beside this one). */
  private fromReferee(event: string, audience: string, session: string, data: Record<string, unknown>) {
    // The GM's computer started again, or came back after a while: what's waiting for it goes again.
    const away = !this.gmHere();
    const restarted = this.gmSession !== null && this.gmSession !== session;
    this.gmSession = session;
    this.roll.heard(session);
    this.state.seen = this.now();
    // (Its Ballad quit, and said so: nobody runs the table from now, without waiting for its silence to say it.)
    if (event === 'here' && data.left === true) {
      this.gmLeft = true;
      this.gmIdle = false;
      if (!away) this.deps.told?.();
      return;
    }
    this.gmLeft = false;
    if (event === 'here') {
      const watching = data.watching === true;
      if (away || watching !== this.gmWatching) this.deps.told?.();
      this.gmWatching = watching;
      this.gmIdle = data.idle === true;
      // (It says nobody's playing, and this computer's Play window is on the table: it didn't hear so. Said again.)
      if (this.gmIdle && (this.deps.watching?.() ?? false) && this.now() - this.saidAt > HELLO_GAP) this.sayHere();
    } else this.ordered(event, audience, session, data);
    if (away || restarted) {
      if (away && event !== 'here') this.deps.told?.();
      // (A computer that just began running the table hasn't heard who's here: said again, not in half a minute.)
      if (this.now() - this.saidAt > HELLO_GAP) this.sayHere();
      // (What was said in the open meanwhile is the table's now, as its computer publishes it.)
      this.opened.clear();
      void this.flush(true);
    }
  }

  /** A Co-GM's computer running the table beside this one: what it sends live, handed over here. */
  fromHere(event: string, audience: string, session: string, data: Record<string, unknown>): void {
    if (this.closed || (audience !== 'table' && audience !== this.deps.account.userId)) return;
    void this.inLine(async () => this.fromReferee(event, audience, session, data));
  }

  /**
   * Another player said something in the open while nobody runs the table (a chat line, a roll, to everyone: nothing
   * that needs a ruling): shown at once, as theirs, until the table's computer publishes it (the same entry).
   */
  private heardOpen(user: string, data: Record<string, unknown>) {
    const c = data.c;
    if (!this.isOpen(c, user) || this.opened.size > 500) return;
    const change = c as TableChange;
    if (this.effective('tableLog', change.id).record) return;
    this.opened.set(change.id, change);
    // (Straight to this player's window, a Co-GM's too.)
    (this.deps.correct ?? this.deps.show)(renamed([change], this.deps.account.userId, this.deps.local));
  }
  /** What's been said in the open while nobody ran the table (by entry), shown until the table has it. */
  private readonly opened = new Map<string, TableChange>();

  /** Whether a change is one a player may say in the open: a new table log entry by them, to everyone, a line or a plain roll. */
  private isOpen(c: unknown, user: string): c is TableChange {
    if (!changeHolds(c, this.worldId) || c.collection !== 'tableLog' || !c.record) return false;
    const r = c.record as { id?: unknown; accountId?: unknown; kind?: unknown; to?: unknown; card?: unknown; worldId?: unknown };
    return r.id === c.id && r.accountId === user && r.worldId === this.worldId && OPEN_KINDS.has(String(r.kind)) && (r.to === undefined || (Array.isArray(r.to) && !r.to.length)) && r.card === undefined;
  }

  /** A player's signing key, as the GM's roster has it. */
  private signOf(user: string): Bytes | null {
    const m = this.state.roster?.members.find((x) => x.user === user && x.role === 'player');
    return m ? fromBase64(m.sign) : null;
  }

  /** One of another player's computers says it's at the table (or, `left`, gone): by its session (phase 6: one person, counted by computer). */
  private saw(user: string, session: string, data: Record<string, unknown>) {
    const before = this.personNow(user);
    this.roll.heard(session);
    const theirs = this.presence.get(user) ?? new Map<string, { at: number; watching: boolean; idle?: boolean }>();
    this.presence.set(user, theirs);
    // A computer that just joined (`hi`) hasn't heard who's here: answered, so it needn't wait for this one's next beat
    // (so many a minute at most, whatever is said).
    const now = this.now();
    if (data.hi === true && data.left !== true && !theirs.has(session)) {
      this.answered = this.answered.filter((t) => now - t < 60_000);
      if (this.answered.length < HELLOS_A_MINUTE) {
        this.answered.push(now);
        this.sayHere();
      }
    }
    if (data.left === true) theirs.delete(session);
    else theirs.set(session, { at: now, watching: data.watching === true, idle: data.idle === true && data.watching !== true });
    for (const [k, v] of theirs) if (now - v.at > 4 * (v.idle ? IDLE_AWAY_AFTER : PLAYER_AWAY_AFTER)) theirs.delete(k);
    const after = this.personNow(user);
    if (before.here !== after.here || before.watching !== after.watching || before.computers !== after.computers) this.deps.told?.();
  }

  /** Whether another player is here (any computer of theirs said so lately), watching, on how many computers. */
  private personNow(user: string): { here: boolean; watching: boolean; computers: number } {
    const now = this.now();
    const fresh = [...(this.presence.get(user) ?? [])].filter(([k, p]) => now - p.at < (p.idle ? IDLE_AWAY_AFTER : PLAYER_AWAY_AFTER) && !this.roll.away(k)).map(([, p]) => p);
    return { here: fresh.length > 0, watching: fresh.some((p) => p.watching), computers: fresh.length };
  }

  /**
   * What went live from the GM to an audience, in order: its number (`s`) the next one taken, it's taken (and what
   * came early after it); a later one waits while what's missing is asked for again, and if that doesn't come soon,
   * this computer catches up from the records and goes on from what came.
   */
  private ordered(event: string, audience: string, session: string, data: Record<string, unknown>) {
    const s = data.s;
    if (!Number.isSafeInteger(s)) return this.handle(event, audience, data);
    const e = this.expect.get(audience);
    if (!e || e.f !== session) {
      this.expect.set(audience, { f: session, s: s as number });
      this.early.delete(audience);
      this.handle(event, audience, data);
      return;
    }
    if ((s as number) <= e.s) return;
    if (s === e.s + 1) {
      e.s = s as number;
      this.handle(event, audience, data);
      return this.drain(audience);
    }
    const early = this.early.get(audience) ?? new Map<number, { event: string; data: Record<string, unknown> }>();
    this.early.set(audience, early);
    if (early.size < 500) early.set(s as number, { event, data });
    if (this.gaps.has(audience)) return;
    void this.ask(audience, session, e.s + 1, (s as number) - 1);
    const gap = setTimeout(() => {
      this.gaps.delete(audience);
      void this.inLine(async () => {
        const still = this.early.get(audience);
        const at = this.expect.get(audience);
        if (!still?.size || !at) return;
        // Not sent again: caught up from what was published, then on from what came.
        await this.pullNow();
        at.s = Math.min(...still.keys()) - 1;
        this.drain(audience);
      });
    }, GAP_WAIT);
    gap.unref?.();
    this.gaps.set(audience, gap);
  }

  private drain(audience: string) {
    const e = this.expect.get(audience);
    const early = this.early.get(audience);
    if (!e || !early) return;
    while (early.has(e.s + 1)) {
      const next = early.get(e.s + 1)!;
      early.delete(e.s + 1);
      e.s++;
      this.handle(next.event, audience, next.data);
    }
    for (const k of [...early.keys()]) if (k <= e.s) early.delete(k);
    if (!early.size) {
      clearTimeout(this.gaps.get(audience));
      this.gaps.delete(audience);
    } else if (!this.gaps.has(audience)) void this.ask(audience, e.f, e.s + 1, Math.min(...early.keys()) - 1);
  }

  /** What one live message from the GM says, taken: records (a view), or a verdict on this player's intents. */
  private handle(event: string, audience: string, data: Record<string, unknown>) {
    if (event === 'verdict') return this.verdict(audience, data);
    if (event !== 'view') return;
    const ver = data.ver;
    if (!viewHolds(data.m, audience, this.worldId) || !Array.isArray(ver) || ver.length !== data.m.changes.length || !ver.every((v) => Array.isArray(v) && typeof v[0] === 'string' && /^[0-9a-f]{32}$/.test(v[0]) && Number.isSafeInteger(v[1]))) return;
    const shown: TableChange[] = [];
    const m = data.m;
    m.changes.forEach((c, i) => this.apply(audience, ver[i][0] as string, ver[i][1] as number, c, shown));
    this.keep();
    this.syncFiles();
    if (shown.length) this.deps.show(renamed(shown, this.deps.account.userId, this.deps.local));
  }

  /** The GM's computer took this player's intents up to `q` (in this stream): they're done; the truth for what it didn't take as sent is shown. */
  private verdict(audience: string, data: Record<string, unknown>) {
    if (audience !== this.deps.account.userId || data.st !== this.state.stream || !Number.isSafeInteger(data.q)) return;
    // (A Co-GM's: the truth of anything in the campaign, as the GM's view has it; a player's: only what a player's view may hold.)
    const holds = (c: unknown): c is TableChange => (this.cogm ? typeof c === 'object' && c !== null && typeof (c as TableChange).collection === 'string' && typeof (c as TableChange).id === 'string' && /^[\w-]{1,200}$/.test((c as TableChange).id) && ((c as TableChange).record === null || typeof (c as TableChange).record === 'object') : changeHolds(c, this.worldId));
    let corrections = Array.isArray(data.c) ? data.c.filter(holds).slice(0, 1000) : [];
    const before = this.state.outbox!.length;
    // (The truth was too big to go live: what this computer has of the table is it, for what those intents changed.)
    if (data.more === true) corrections = this.truthFor(this.state.outbox!.filter((o) => o.q <= (data.q as number)));
    this.state.outbox = this.state.outbox!.filter((o) => o.q > (data.q as number));
    for (const q of [...this.sentAt.keys()]) if (q <= (data.q as number)) this.sentAt.delete(q);
    if (before !== this.state.outbox.length) this.keep();
    // (A Co-GM's change the table didn't take as they made it: said once, plainly.)
    if (data.no === true && before !== this.state.outbox.length) this.deps.note?.(REFUSED_NOTE);
    if (corrections.length) (this.deps.correct ?? this.deps.show)(renamed(corrections, this.deps.account.userId, this.deps.local));
  }

  /** What the intents changed, as this computer has the table (online ids). */
  private truthFor(list: Outgoing[]): TableChange[] {
    const keys = new Map<string, { collection: string; id: string }>();
    for (const o of list) if (o.m.type === 'changes') for (const c of o.m.changes) keys.set(`${c.collection}/${c.id}`, c);
    return [...keys.values()].map((c) => this.effective(c.collection, c.id));
  }

  /** A file this computer couldn't fetch from its catalog address: the GM's computer is asked to upload it (phase 6). */
  private async want(name: string) {
    const own = this.ownKeys();
    if (!own || !this.channel) return;
    const frame = await sealLiveFrame(this.deps.account, own, 1, this.space, 'want', this.deps.account.userId, this.session, ++this.count, { name, at: this.now() });
    await this.channel?.send('want', frame, undefined, GM_TOPIC).catch(() => {});
  }

  /** Asks the GM's computer for what went live to an audience that didn't come (numbers `from` to `to`). */
  private async ask(audience: string, session: string, from: number, to: number) {
    const own = this.ownKeys();
    if (!own || !this.channel || to < from) return;
    const me = this.deps.account.userId;
    const frame = await sealLiveFrame(this.deps.account, own, 1, this.space, 'ask', me, this.session, ++this.count, { a: audience, from, to: Math.min(to, from + 199), f: session, at: this.now() });
    await this.channel?.send('ask', frame, undefined, GM_TOPIC).catch(() => {});
  }

  // -- Playing: this player's intents, to the GM's computer --------------------

  /**
   * Something this player's window would change, for the GM's computer to judge: numbered, kept (with what this
   * computer keeps) until it's taken, and sent now if the table's reachable (else when it is).
   */
  intend(intent: TableIntent): void {
    if (this.closed || this.state.state !== 'in') return;
    // (It's this player's, whoever the window said: online, by their Monospace account.)
    const m = renamed({ ...intent, from: this.deps.local } as TableIntent, this.deps.local, this.deps.account.userId);
    // Nobody runs the table: what needs no ruling (a line, a roll, to everyone) is said in the open too.
    if (!this.gmHere() && m.type === 'changes') for (const c of m.changes) if (this.isOpen(c, this.deps.account.userId)) void this.sayOpen(c);
    // A token dragged: what's not sent yet goes as where it is now (latest wins, per thing; its number stays).
    const last = this.state.outbox?.[this.state.outbox.length - 1];
    if (last && !this.sentAt.has(last.q) && !last.files && !last.big && coalesces(last.m, m)) {
      last.m = m;
      last.made = this.now();
      this.keep();
      return this.flushSoon();
    }
    const q = (this.state.q ?? 0) + 1;
    this.state.q = q;
    this.state.outbox = [...(this.state.outbox ?? []), { q, m, made: this.now() }];
    this.keep();
    if (m.type === 'changes' && m.changes.every((c) => COALESCED.has(c.collection))) return this.flushSoon();
    void this.flush();
  }

  /** Sent in a moment (CAPS.coalesce): what's dragged meanwhile goes as one. */
  private flushSoon() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, CAPS.coalesce);
    this.flushTimer.unref?.();
  }
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  /** A line said in the open (nobody runs the table): to everyone at it, signed by this player, sealed with the table's key. */
  private async sayOpen(c: TableChange) {
    if (!this.channel || !this.keys.size) return;
    const frame = await sealLiveFrame(this.deps.account, this.keys, latestEpoch(this.keys), this.space, 'open', this.deps.account.userId, this.session, ++this.count, { c, at: this.now() });
    await this.channel?.send('open', frame).catch(() => {});
  }

  /** What this player sent that the GM's computer hasn't taken yet: its changes, as this computer has them (the referee counts them). */
  owed(): TableChange[] {
    return renamed(
      (this.state.outbox ?? []).flatMap((o) => (o.m.type === 'changes' ? o.m.changes : [])),
      this.deps.account.userId,
      this.deps.local,
    );
  }

  /** Sends what's waiting for the GM's computer, in order: each not sent lately (`again`: every one). One too old is dropped, with a note. */
  flush(again = false): Promise<unknown> {
    this.going = this.going.then(() => this.send(again)).catch(() => {});
    return this.going;
  }

  private async send(again: boolean) {
    const now = this.now();
    const stale = (this.state.outbox ?? []).filter((o) => now - o.made > STALE_AFTER);
    if (stale.length) this.drop(stale, STALE_NOTE);
    const own = this.ownKeys();
    if (this.closed || !own || !this.channel || !this.connected || this.state.state !== 'in') return;
    const outbox = this.state.outbox ?? [];
    const low = outbox[0]?.q;
    for (const o of outbox) {
      const last = this.sentAt.get(o.q);
      if (!again && last !== undefined && now - last < RESEND_AFTER) continue;
      const me = this.deps.account.userId;
      // The player's own pictures it shows, at the table for the GM's computer (once each).
      if (o.files === undefined && !this.deps.loop?.runs?.()) {
        o.files = await this.uploadFiles(o.m).catch(() => undefined);
        if (o.files) this.keep();
      }
      const body: Record<string, unknown> = { m: o.m, q: o.q, st: this.state.stream, low, at: this.now(), ...(o.files && Object.keys(o.files).length ? { files: o.files } : {}) };
      // Too big to go live even in pieces: a sealed file at the table, and the intent says where (and its key).
      if (!fitsLive(body)) {
        o.big ??= (await this.uploadIntent(o.m).catch(() => null)) ?? undefined;
        if (!o.big) {
          this.drop([o], 'That was too big to send to the table: it’s as it was.');
          continue;
        }
        this.keep();
        delete body.m;
        body.big = o.big;
      }
      // (A Co-GM's computer beside this one runs the table: handed over, as the channel won't bring it back.)
      if (this.deps.loop?.toHost(body)) {
        this.sentAt.set(o.q, now);
        continue;
      }
      const frame = await sealLiveFrame(this.deps.account, own, 1, this.space, 'intent', me, this.session, ++this.count, body);
      if (!this.channel) return;
      // (On the referees' topic: only the computers that may run the table hear it.)
      await this.channel.send('intent', frame, undefined, GM_TOPIC).catch(() => {});
      this.sentAt.set(o.q, now);
    }
  }

  /** A file of this player's put at the table (its own folder there), sealed with a key worked out from their account key: where, and its key. */
  private async upload(bytes: Uint8Array): Promise<Upload | null> {
    const me = this.deps.account.userId;
    const h = sha(bytes);
    const o = await fileName(this.deps.account, this.space, me, h);
    const key = await fileKey(this.deps.account, this.space, me, h);
    const answer = await this.deps.server.putFile(this.space, { audience: me, name: o }, await sealFile(key, bytes, this.space, o));
    return answer === 'full' ? null : { o, k: toBase64(key), h, n: bytes.length };
  }

  /**
   * The player's own pictures an intent's sheets and tokens show (a brought character's portrait, their token's picture:
   * phase 6), which this computer has beside its vault: put at the table for the GM's computer, once each.
   */
  private async uploadFiles(m: TableIntent): Promise<Record<string, Upload>> {
    const out: Record<string, Upload> = {};
    const media = this.deps.ownMedia;
    if (!media || m.type !== 'changes') return out;
    // (A Co-GM's: whatever their changes show that's their own, a scene's map and its music too; the GM's computer, or
    // whichever runs the table, takes it in and puts it at the table.)
    const all = this.cogm;
    const shown = mediaIn(m.changes.filter((c) => all || c.collection === 'pcs' || c.collection === 'tokens').map((c) => c.record));
    const uploads = (this.state.uploads ??= {});
    for (const name of shown) {
      const kind = mediaKind(name);
      if (!kind || (!all && kind !== 'maps') || Object.keys(out).length >= 20) continue;
      if (uploads[name]) {
        out[name] = uploads[name];
        continue;
      }
      const bytes = await media.read(kind, name).catch(() => null);
      if (!bytes || !bytesFit(name, bytes)) continue;
      const up = await this.upload(bytes);
      if (!up) continue;
      uploads[name] = up;
      out[name] = up;
    }
    return out;
  }

  /** An intent too big to go live (phase 6), as a sealed file at the table. */
  private async uploadIntent(m: TableIntent): Promise<Upload | null> {
    const bytes = new TextEncoder().encode(JSON.stringify(m));
    return bytes.length > BIG_MOST ? null : this.upload(bytes);
  }

  /** Intents that won't be sent: out of the outbox, a note in Play's window, and what they'd have changed shown as this computer has it. */
  private drop(list: Outgoing[], note: string) {
    const gone = new Set(list.map((o) => o.q));
    this.state.outbox = (this.state.outbox ?? []).filter((o) => !gone.has(o.q));
    this.keep();
    this.deps.note?.(note);
    const keys = new Map<string, { collection: string; id: string }>();
    for (const o of list) if (o.m.type === 'changes') for (const c of o.m.changes) keys.set(`${c.collection}/${c.id}`, c);
    const truth = [...keys.values()].map((c) => this.effective(c.collection, c.id));
    if (truth.length) this.deps.show(renamed(truth, this.deps.account.userId, this.deps.local));
  }

  // -- Who's at the table --------------------------------------------------------

  /**
   * Says this player is at the table (and whether Play's window is open on it), signed, for everyone at it. `hi`: this
   * computer just joined, and would like to hear who else is here (they answer with their own).
   */
  sayHere(left = false, hi = false): void {
    if (this.closed && !left) return;
    if (!this.channel || !this.keys.size || this.state.state !== 'in') return;
    const me = this.deps.account.userId;
    const epoch = latestEpoch(this.keys);
    const channel = this.channel;
    this.saidAt = this.now();
    const watching = !left && (this.deps.watching?.() ?? false);
    // This computer's Play window is on a table its computer called idle: that one should say it's here at once (it
    // beats every 10 s while anybody plays). Not heard within WAKE_WAIT, nobody runs the table.
    if (watching && this.gmIdle) {
      this.gmIdle = false;
      if (this.state.seen !== null) this.state.seen = Math.min(this.state.seen, this.now() - AWAY_AFTER + WAKE_WAIT);
      this.wake();
    }
    this.going = this.going.then(async () => {
      // (`idle`: Play's window isn't on the table here, so this is said only every IDLE_EVERY: here for that much longer.)
      const frame = await sealLiveFrame(this.deps.account, this.keys, epoch, this.space, 'presence', me, this.session, ++this.count, { at: this.now(), watching, ...(left ? { left: true } : {}), ...(hi && !left ? { hi: true } : {}), ...(!watching && !left ? { idle: true } : {}) });
      await channel.send('presence', frame, 'presence');
    }).catch(() => {});
  }

  /** The table's computer was asked to wake (above): the windows are told when its answer is due, come or not. */
  private wake() {
    if (this.waking) clearTimeout(this.waking);
    this.waking = setTimeout(() => {
      this.waking = null;
      if (!this.closed) this.deps.told?.();
    }, WAKE_WAIT + 100);
    this.waking.unref?.();
  }
  private waking: ReturnType<typeof setTimeout> | null = null;

  /** When this computer last said it's here, and when it answered a computer that just joined (HELLOS_A_MINUTE). */
  private helloAgain: ReturnType<typeof setTimeout> | null = null;
  private saidAt = 0;
  private answered: number[] = [];

  /** Who's at the table, as this computer hears it: the GM and the players (the GM's roster), whether each is here and watching. */
  people(): TablePerson[] {
    const me = this.deps.account.userId;
    const members = this.state.roster?.members ?? [{ user: this.gm.user, name: this.gm.name, role: 'gm' as const, key: '', sign: '' }];
    return members.map((m): TablePerson => {
      const you = m.user === me;
      const gm = m.role === 'gm';
      const seen = this.personNow(m.user);
      const here = you ? this.connected : gm ? this.gmHere() : seen.here;
      const watching = you ? (this.deps.watching?.() ?? false) : gm ? here && this.gmWatching : seen.watching;
      return { user: renamed(m.user, me, this.deps.local), name: gm ? this.gm.name : m.name, role: m.role, here, watching, you, ...(m.cogm ? { cogm: true } : {}), ...(!you && !gm ? { computers: seen.computers } : {}) };
    });
  }

  /** Whether the GM's Ballad is running now (heard from lately). */
  gmHere(): boolean {
    // (An idle table's computer says it's here only every IDLE_EVERY.)
    return !this.gmLeft && !this.roll.away(this.gmSession) && this.state.seen !== null && this.now() - this.state.seen < (this.gmIdle ? IDLE_AWAY_AFTER : AWAY_AFTER);
  }

  /** The campaign as this computer has it, as a vault (what Play's window loads), as this account here sees it. */
  vault(): VaultFile {
    const out: Record<string, Record<string, unknown>> = {};
    let version = 1;
    const own = new Map<string, TableChange>();
    for (const [at, r] of Object.entries(this.state.records)) {
      if (!r.change || r.change.collection === 'media') continue;
      if (at.startsWith('table/')) {
        if (r.change.collection === 'meta') version = (r.change.record as { version?: number } | null)?.version ?? version;
        else if (r.change.record) (out[r.change.collection] ??= {})[r.change.id] = r.change.record;
      } else own.set(`${r.change.collection}/${r.change.id}`, r.change);
    }
    for (const c of own.values()) if (c.record && c.collection !== 'meta') (out[c.collection] ??= {})[c.id] = c.record;
    // (Said in the open while nobody ran the table, until the table has it.)
    for (const c of this.opened.values()) if (!out.tableLog?.[c.id]) (out.tableLog ??= {})[c.id] = c.record;
    // (The GM isn't an account on this computer: their name, as the invite gave it.)
    const world = out.worlds?.[this.worldId] as { tabletop?: Record<string, unknown> } | undefined;
    if (world) out.worlds![this.worldId] = { ...world, tabletop: { ...world.tabletop, gmName: this.gm.name } };
    return renamed({ version, ...out } as VaultFile, this.deps.account.userId, this.deps.local);
  }

  /** What Play's Home shows of it. */
  summary(): JoinedCampaign {
    const world = (this.vault().worlds ?? {})[this.worldId];
    return { space: this.space, worldId: this.worldId, name: world?.name || this.state.card.campaign || 'Untitled Campaign', gm: this.gm.name, gmId: this.gm.user, state: this.state.state, gmHere: this.gmHere(), seen: this.state.seen ? new Date(this.state.seen).toISOString() : null, connected: this.connected, waiting: this.state.outbox?.length ?? 0 };
  }

  /** Leaves the table (you're off it; what you have here goes): what's waiting is sent first (leaving the campaign, say). */
  async leave(): Promise<void> {
    await this.flush(true);
    this.sayHere(true);
    await this.going;
    this.state.state = 'out';
    this.close();
    await this.deps.server.removeMember(this.space, this.deps.account.userId).catch(() => false);
    // (Its files go too: they were the table's.)
    await this.deps.store?.clear().catch(() => {});
    this.deps.keep(null);
  }

  /** Ballad quits here (or the account signs out): this computer says it's gone (so it isn't shown here for minutes more), then as close(). */
  async quit(): Promise<void> {
    if (!this.closed) {
      this.sayHere(true);
      await this.going;
    }
    this.close();
  }

  close(): void {
    this.closed = true;
    this.roll.close();
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.helloAgain) clearTimeout(this.helloAgain);
    if (this.waking) clearTimeout(this.waking);
    if (this.poll) clearInterval(this.poll);
    if (this.presenceBeat) clearInterval(this.presenceBeat);
    for (const gap of this.gaps.values()) clearTimeout(gap);
    this.files?.close();
    this.channel?.leave();
    this.channel = null;
  }

  /** (For tests: how many live messages wait for one that's missing.) */
  waitingLive(): number {
    return [...this.early.values()].reduce((n, m) => n + m.size, 0);
  }

  /** (For tests: everything that came has been taken in, and everything waiting to go has gone.) */
  async settle(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
      await this.flush();
    }
    for (let i = 0; i < 3; i++) {
      await this.line;
      await this.going;
    }
  }
}
