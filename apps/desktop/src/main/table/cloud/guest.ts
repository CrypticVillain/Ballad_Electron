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
 */
import type { TableChange } from '../../../shared/ipc';
import { fromBase64, latestEpoch, linkToken, sealHello, toBase64, type Account, type Bytes, type SpaceKeys } from '../../../shared/cloud/seal';
import { viewHolds } from '../../../shared/table/check';
import { inviteParts, type JoinedCampaign, type JoinOffer } from '../../../shared/table/online';
import { renamed } from '../referee';
import type { VaultFile } from '../transport';
import { openRoster, replaces, type Roster } from './roster';
import { linkKeys, openCard, openKeys, openLiveFrame, openPlayerKey, openSigned, type Card, type LiveFrame } from './sealing';
import { CloudError, type TableChannel, type TableServer } from './server';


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
  /** When the GM's computer was last heard from (ms). */
  seen: number | null;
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
  /** Something the windows show changed (let in, the GM came or went). */
  told?(): void;
  now?(): number;
};

/** A live message: no bigger than this, at most IN_WINDOW in WINDOW ms, sent no longer ago than FRESH. */
const FRAME_MOST = 300 * 1024;
const WINDOW = 5000;
const IN_WINDOW = 200;
const FRESH = 4 * 60_000;
/** The GM's Ballad says it's running every 10 s: not heard from for this long, it isn't. */
export const AWAY_AFTER = 25_000;
const POLL_EVERY = 4000;

const LIVE_FRAME = (x: unknown): x is LiveFrame => {
  const f = x as Partial<LiveFrame>;
  return typeof f === 'object' && f !== null && typeof f.d === 'string' && f.d.length <= FRAME_MOST && Number.isSafeInteger(f.e) && typeof f.a === 'string' && f.a.length <= 64 && typeof f.f === 'string' && /^[\w-]{8,64}$/.test(f.f) && Number.isSafeInteger(f.n) && f.n! > 0;
};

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
  private heard = new Map<string, number>();
  private times: number[] = [];
  private closed = false;
  private pulling = false;

  constructor(
    private readonly deps: GuestDeps,
    public state: GuestState,
  ) {}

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

  /** Looks for whether you're let in (waiting, every few seconds), then catches up and listens. */
  async connect(): Promise<void> {
    await this.check();
    this.poll = setInterval(() => void this.check().catch(() => {}), POLL_EVERY);
    this.poll.unref?.();
  }

  /** Whether you're at the table now: let in, still waiting, or out. Let in: its keys, then what was published, then live. */
  async check(): Promise<void> {
    if (this.closed) return;
    const spaces = await this.deps.server.spaces().catch((e: unknown) => {
      if (e instanceof CloudError && e.why === 'offline') return null;
      throw e;
    });
    if (!spaces) return;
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
      return;
    }
    if (!this.channel || (row && !this.keys.has(row.epoch))) await this.loadKeys();
    if (!this.channel) {
      this.channel = this.deps.server.channel(this.space);
      this.channel.join((m) => {
        if (m.event === 'view' || m.event === 'here') this.onLive(m.event, m.payload);
        else if (m.event === 'records') void this.pull().catch(() => {});
        else if (m.event === 'people') void this.check().catch(() => {});
      });
    }
    await this.pull();
  }

  private async loadKeys() {
    this.keys = await openKeys(this.deps.account, this.space, await this.deps.server.keys(this.space), fromBase64(this.gm.key));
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
          if (shown.length) this.deps.show(renamed(shown, this.deps.account.userId, this.deps.local));
          if (!page.records.length) break;
        }
      } finally {
        this.pulling = false;
      }
    });
  }

  /** One record, opened and checked, taken if it's newer than what's here. False: it can't be opened yet (its key hasn't come). */
  private async take(audience: string, rid: string, version: number, sealed: Bytes, epoch: number, shown: TableChange[]): Promise<boolean> {
    const at = `${audience}/${rid}`;
    if ((this.state.records[at]?.version ?? 0) >= version) return true;
    const place = (e: number) => ({ space: this.space, id: rid, epoch: e });
    const own = audience === 'table' ? null : this.ownKeys();
    // What's theirs alone opens with their own key; their key itself (and the table's view) with the table's.
    let said = own ? await openSigned(sealed, own, place(1), audience, this.gmSign()) : undefined;
    if (said === undefined) said = await openSigned(sealed, this.keys, place(epoch), audience, this.gmSign());
    if (said === undefined) {
      // The GM's list of who's at the table.
      if (audience === 'table') {
        const roster = await openRoster(sealed, this.keys, this.space, this.gmSign());
        if (roster && replaces(roster, this.state.roster)) this.state.roster = roster;
        return true;
      }
      return Boolean(own);
    }
    const m = said as { type?: unknown; sealed?: unknown };
    if (m.type === 'player-key' && audience === this.deps.account.userId && typeof m.sealed === 'string') {
      const key = await openPlayerKey(this.deps.account, fromBase64(this.gm.key)!, fromBase64(m.sealed) ?? new Uint8Array(), this.space);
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
    shown.push(this.effective(change.collection, change.id));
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

  /** What came live: from the GM (signed, sealed with the key in use for its audience), once, lately, and not too much. */
  private onLive(event: string, payload: unknown) {
    if (this.closed || !LIVE_FRAME(payload)) return;
    const frame = payload;
    if (frame.a !== 'table' && frame.a !== this.deps.account.userId) return;
    const now = this.now();
    this.times = this.times.filter((t) => now - t < WINDOW);
    if (this.times.length >= IN_WINDOW) return;
    this.times.push(now);
    void this.inLine(async () => {
      const keys = frame.a === 'table' ? this.keys : this.ownKeys();
      if (!keys || (frame.a === 'table' && frame.e !== latestEpoch(this.keys))) return;
      const data = (await openLiveFrame(frame, keys, this.space, event, this.gmSign())) as { at?: unknown; m?: unknown; ver?: unknown } | undefined;
      if (!data || typeof data.at !== 'number' || Math.abs(this.now() - data.at) > FRESH) return;
      // (Taken once: its count has to go up, within the GM's session.)
      if (frame.n <= (this.heard.get(frame.f) ?? 0)) return;
      this.heard.set(frame.f, frame.n);
      if (event === 'here') {
        const away = !this.gmHere();
        this.state.seen = this.now();
        if (away) this.deps.told?.();
        return;
      }
      const ver = data.ver;
      if (!viewHolds(data.m, frame.a, this.worldId) || !Array.isArray(ver) || ver.length !== data.m.changes.length || !ver.every((v) => Array.isArray(v) && typeof v[0] === 'string' && /^[0-9a-f]{32}$/.test(v[0]) && Number.isSafeInteger(v[1]))) return;
      const shown: TableChange[] = [];
      data.m.changes.forEach((c, i) => this.apply(frame.a, ver[i][0] as string, ver[i][1] as number, c, shown));
      this.state.seen = this.now();
      this.keep();
      if (shown.length) this.deps.show(renamed(shown, this.deps.account.userId, this.deps.local));
    });
  }

  /** Whether the GM's Ballad is running now (heard from lately). */
  gmHere(): boolean {
    return this.state.seen !== null && this.now() - this.state.seen < AWAY_AFTER;
  }

  /** The campaign as this computer has it, as a vault (what Play's window loads), as this account here sees it. */
  vault(): VaultFile {
    const out: Record<string, Record<string, unknown>> = {};
    let version = 1;
    const own = new Map<string, TableChange>();
    for (const [at, r] of Object.entries(this.state.records)) {
      if (!r.change) continue;
      if (at.startsWith('table/')) {
        if (r.change.collection === 'meta') version = (r.change.record as { version?: number } | null)?.version ?? version;
        else if (r.change.record) (out[r.change.collection] ??= {})[r.change.id] = r.change.record;
      } else own.set(`${r.change.collection}/${r.change.id}`, r.change);
    }
    for (const c of own.values()) if (c.record && c.collection !== 'meta') (out[c.collection] ??= {})[c.id] = c.record;
    // (The GM isn't an account on this computer: their name, as the invite gave it.)
    const world = out.worlds?.[this.worldId] as { tabletop?: Record<string, unknown> } | undefined;
    if (world) out.worlds![this.worldId] = { ...world, tabletop: { ...world.tabletop, gmName: this.gm.name } };
    return renamed({ version, ...out } as VaultFile, this.deps.account.userId, this.deps.local);
  }

  /** What Play's Home shows of it. */
  summary(): JoinedCampaign {
    const world = (this.vault().worlds ?? {})[this.worldId];
    return { space: this.space, worldId: this.worldId, name: world?.name || this.state.card.campaign || 'Untitled Campaign', gm: this.gm.name, gmId: this.gm.user, state: this.state.state, gmHere: this.gmHere(), seen: this.state.seen ? new Date(this.state.seen).toISOString() : null };
  }

  /** Leaves the table (you're off it; what you have here goes). */
  async leave(): Promise<void> {
    this.close();
    await this.deps.server.removeMember(this.space, this.deps.account.userId).catch(() => false);
    this.deps.keep(null);
  }

  close(): void {
    this.closed = true;
    if (this.poll) clearInterval(this.poll);
    this.channel?.leave();
    this.channel = null;
  }

  /** (For tests: everything that came has been taken in.) */
  async settle(): Promise<void> {
    for (let i = 0; i < 3; i++) await this.line;
  }
}
