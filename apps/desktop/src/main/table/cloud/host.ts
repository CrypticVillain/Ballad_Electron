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
import { linkKeys, newPlayerKey, openKeys, openLiveFrame, openSigned, sealCard, sealLiveFrame, sealOwn, sealPlayerKey, sealSigned } from './sealing';
import { BATCH_MOST, measureClock, type RecordPut, type TableChannel, type TableServer } from './server';
import { AWAY_AFTER, FRAME_MOST, FRESH, isLiveFrame, RECENT_MOST } from './live';
import { mediaIn, type MediaKind, type TableRoom } from '../../../shared/table/media';
import { HostFiles, type HostFilesState } from './files';

/** What the GM's computer keeps of a campaign online (in the keychain: main/table/online.ts). */
export type HostState = {
  space: string;
  worldId: string;
  /** Invite links made here: their secrets, by invite id. */
  invites: Record<string, string>;
  /** The players let in: their public keys as their hello gave them, their name, and their own key (base64). */
  people: Record<string, { key: string; sign: string; name: string; own: string }>;
  /** The table's files (phase 4): what's known of the GM's, and what's been unused since when. */
  files?: HostFilesState;
};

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
  media?: { read(kind: MediaKind, name: string): Promise<Uint8Array | null>; library?(): Promise<Map<string, string>> };
  now?(): number;
};

/** What a player's computer sends live: an intent (`m`), numbered (`q`) in its stream (`st`), with the first it's still waiting on (`low`). */
type Sent_ = { m: TableIntent; q: number; st: string; low: number; at: number };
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
/** A live message bigger than this isn't sent live: the players pull it (they're told something was written). */
const LIVE_MOST = 200 * 1024;
export const HERE_EVERY = 10_000;

const keyOf = (c: { collection: string; id: string }) => `${c.collection}/${c.id}`;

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
  /** The last count heard from each player's session, and when each player last sent (rate). */
  private readonly heard = new Map<string, number>();
  private readonly times = new Map<string, number[]>();
  /** Who's at the table: when each player's computer last said so (this computer's clock), and whether their Play window is open on it. */
  private readonly presence = new Map<string, { at: number; watching: boolean }>();
  /** The server's time minus this computer's (ms), as measured when connecting. */
  offset = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  /** The table's files (phase 4), if this computer gives them. */
  readonly files: HostFiles | null;
  /** The manifests last published, by audience (what tidy() goes by). */
  private manifests = new Map<string, Map<string, unknown>>();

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
  private get me() {
    return this.deps.account.userId;
  }

  /** Puts a campaign online: its table made, with its first key (your own copy) and your hello. */
  static async start(deps: HostDeps, worldId: string): Promise<TableHost> {
    const space = randomUUID();
    const key = newSpaceKey();
    const keys = new Map([[1, key]]);
    if ((await deps.server.createSpace(space, await sealOwn(deps.account, key, space, 1), await sealHello(deps.account, deps.name, keys, space))) !== 'ok') throw new Error('That table is there already.');
    const state: HostState = { space, worldId, invites: {}, people: {} };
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

  /** Joins the table: its keys, what was published before (so only what's changed is written again), who's there; then publishes. */
  async connect(): Promise<void> {
    this.records = this.deps.vault();
    await this.inLine(async () => {
      await this.loadKeys();
      await this.readBack();
    });
    this.listen();
    void this.measure();
    await this.upkeep();
    await this.publish();
    this.beat();
    this.beating = setInterval(() => this.beat(), HERE_EVERY);
    this.beating.unref?.();
  }

  /** On the table's channel: who's there changed, a player's intent, a player asking for what they missed, a player saying they're here. Dropped, joined again. */
  private listen() {
    const channel = this.deps.server.channel(this.space);
    this.channel = channel;
    channel.join(
      (m) => {
        if (m.event === 'people') void this.upkeep().catch(() => {});
        else if (m.event === 'intent' || m.event === 'ask' || m.event === 'presence') this.fromPlayer(m.event, m.payload);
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

  /** The server's time against this computer's (the music's clock). */
  private async measure() {
    const offset = await measureClock(this.deps.server).catch(() => null);
    if (offset !== null) this.offset = offset;
  }

  private async loadKeys() {
    this.keys = await openKeys(this.deps.account, this.space, await this.deps.server.keys(this.space), null);
    if (!this.keys.size) throw new Error('This computer can’t open the table’s key.');
  }

  /** What's published already (the GM may read it all): its versions, and what each says, so it's written again only when it changes. */
  private async readBack() {
    this.sent.clear();
    let cursor: unknown = null;
    for (let i = 0; i < 1000; i++) {
      const page = await this.deps.server.pullRecords(this.space, cursor);
      for (const row of page.records) {
        const sent = this.sent.get(row.audience) ?? new Map<string, Sent>();
        this.sent.set(row.audience, sent);
        const sign = this.deps.account.signPublic;
        // (What's a player's alone opens with their own key; their key itself, and the table's view, with the table's.)
        const own = row.audience !== 'table' && this.state.people[row.audience] ? await openSigned(row.sealed, this.audienceKeys(row.audience), { space: this.space, id: row.id, epoch: 1 }, row.audience, sign) : undefined;
        const said = own ?? (await openSigned(row.sealed, this.keys, { space: this.space, id: row.id, epoch: row.epoch }, row.audience, sign));
        const m = said as { type?: string; changes?: TableChange[] } | undefined;
        if (m?.type === 'records' && m.changes?.length === 1) sent.set(keyOf(m.changes[0]!), { rid: row.id, version: row.version, json: JSON.stringify(m.changes[0]!.record) });
        else if (m?.type === 'player-key') sent.set(PLAYER_KEY, { rid: row.id, version: row.version, json: '' });
        else if (row.audience === 'table' && row.id === (await this.rid(ROSTER))) {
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

  private rid = (key: string) => recordId(this.keys, this.space, key);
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
    if (this.closed || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.publish().catch(() => this.later());
    }, 120);
    this.timer.unref?.();
  }

  /** Publishing didn't go through (the cloud out of reach, a new key): tried again in a while; what's changed since goes with it. */
  private later() {
    if (this.closed || this.retry) return;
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
    if (!this.files) return;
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
      if (this.closed || !this.records) return;
      const { out: views, media } = this.views();
      await this.withFiles(views, media);
      const puts: (RecordPut & { key: string; json: string; change?: TableChange })[] = [];
      for (const [audience, now] of views) {
        const sent = this.sent.get(audience) ?? new Map<string, Sent>();
        this.sent.set(audience, sent);
        const keys = this.audienceKeys(audience);
        const place = async (key: string) => ({ space: this.space, id: sent.get(key)?.rid ?? (await this.rid(`${audience}/${key}`)), epoch: audience === 'table' ? this.epoch() : 1 });
        // Their own key comes first, sealed to them (so they can open what follows).
        if (audience !== 'table' && (!sent.has(PLAYER_KEY) || all)) {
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
      if (!puts.length) return;
      const written: typeof puts = [];
      for (let i = 0; i < puts.length; i += BATCH_MOST) {
        const batch = puts.slice(i, i + BATCH_MOST);
        const answer = await this.deps.server.putRecords(this.space, this.epoch(), batch.map(({ audience, id, sealed, base }) => ({ audience, id, sealed, base })));
        if ('keyChanged' in answer) {
          // (Another computer of the GM's gave it a new key: taken in, and everything again with it, next time.)
          await this.loadKeys();
          this.rosterSent = '';
          throw new Error('The table has a new key.');
        }
        for (const p of batch) {
          const v = answer.written[`${p.audience}/${p.id}`];
          if (v === undefined) continue;
          this.sent.get(p.audience)!.set(p.key, { rid: p.id, version: v, json: p.json });
          written.push({ ...p, base: v });
        }
        // (Written meanwhile by another computer of the GM's: what's there is read back, and written over next time.)
        if (answer.refused.length) await this.readBack();
      }
      await this.sendLive(written);
    }).then(() => this.tidy());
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
      // (Too big to go live: the players pull it, told that something was written. Its number isn't taken, so nobody waits for it.)
      if (JSON.stringify(data).length > LIVE_MOST) continue;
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
    if (this.closed || !this.channel) return;
    this.beaten = sealLiveFrame(this.deps.account, this.keys, this.epoch(), this.space, 'here', 'table', this.session, ++this.count, { at: this.now(), watching: this.deps.watching?.() ?? false })
      .then((frame) => this.channel?.send('here', frame))
      .catch(() => {});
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
    void this.inLine(async () => {
      const keys = event === 'presence' ? this.keys : this.audienceKeys(frame.a);
      if (event === 'presence' ? frame.e !== this.epoch() : frame.e !== 1) return;
      const data = (await openLiveFrame(frame, keys, this.space, event, fromBase64(who.sign)!)) as Record<string, unknown> | undefined;
      if (!data || typeof data.at !== 'number' || Math.abs(this.now() - data.at) > FRESH) return;
      // (Taken once: its count has to go up, within that computer's session.)
      const heard = `${frame.a} ${frame.f}`;
      if (frame.n <= (this.heard.get(heard) ?? 0)) return;
      this.heard.set(heard, frame.n);
      if (event === 'presence') return this.saw(frame.a, data);
      if (event === 'ask') return this.resend(frame.a, data);
      await this.intent(frame.a, data);
    });
  }

  /** A player's computer says they're at the table (or, `left`, that they've gone). */
  private saw(user: string, data: Record<string, unknown>) {
    const was = this.presence.get(user);
    const now = { at: data.left === true ? 0 : this.now(), watching: data.watching === true && data.left !== true };
    this.presence.set(user, now);
    if (!was || was.watching !== now.watching || (was.at === 0) !== (now.at === 0) || this.now() - was.at > AWAY_AFTER) this.deps.told?.();
  }

  /** A player who missed what went live to them (or the table) asks for it again: sent again, if it's still kept. */
  private async resend(user: string, data: Record<string, unknown>) {
    const { a, from, to, f } = data;
    if (f !== this.session || (a !== 'table' && a !== user) || typeof from !== 'number' || typeof to !== 'number' || to < from || to - from > RECENT_MOST) return;
    for (const r of this.recent.get(a) ?? []) if (r.s >= from && r.s <= to) await this.sendFrame(r.event, a, r.data);
  }

  /** A player's intent: taken in the order they made it (waiting for one that's missing), once. */
  private async intent(user: string, data: Record<string, unknown>) {
    const { m, q, st, low } = data;
    if (!Number.isSafeInteger(q) || !Number.isSafeInteger(low) || typeof st !== 'string' || st.length > 64 || (low as number) > (q as number)) return;
    if (!isTableMessage(m) || !['changes', 'leaveCampaign', 'leaveSheet', 'answer'].includes(m.type) || (m as TableIntent).from !== user || JSON.stringify(m).length > FRAME_MOST) return;
    const sent: Sent_ = { m: m as TableIntent, q: q as number, st, low: low as number, at: data.at as number };
    // Each of a player's computers has a stream of its own (phase 5: their laptop and their desktop at the same table).
    const stream = `${user} ${st}`;
    let t = this.taken.get(stream);
    // A stream not seen before (a computer started again, or this one did): from the first it's still waiting on.
    if (!t) {
      const theirs = [...this.taken.keys()].filter((k) => k.startsWith(`${user} `));
      if (theirs.length >= STREAMS_MOST) this.forget(theirs[0]!);
      t = { st, q: sent.low - 1 };
      this.taken.set(stream, t);
    }
    if (sent.q <= t.q) return this.verdict(user, stream, sent.q);
    const held = this.held.get(stream) ?? new Map<number, Sent_>();
    this.held.set(stream, held);
    if (held.size < WAITING_MOST) held.set(sent.q, sent);
    while (held.has(t.q + 1)) {
      const next = held.get(t.q + 1)!;
      held.delete(next.q);
      t.q = next.q;
      const corrections = this.judgeIntent(next.m);
      const kept = this.verdicts.get(stream) ?? new Map<number, TableChange[]>();
      kept.set(next.q, corrections);
      for (const k of [...kept.keys()]) if (k <= next.q - VERDICTS_KEPT) kept.delete(k);
      this.verdicts.set(stream, kept);
      await this.verdict(user, stream, next.q);
    }
  }

  /** A stream of a player's computer forgotten (the oldest, when they have too many). */
  private forget(stream: string) {
    this.taken.delete(stream);
    this.held.delete(stream);
    this.verdicts.delete(stream);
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

  /** Tells a player which of their intents are taken (all up to the last), with the truth for one that wasn't taken as sent. */
  private async verdict(user: string, stream: string, q: number) {
    const t = this.taken.get(stream);
    if (!t) return;
    await this.say('verdict', user, { q: t.q, st: t.st, c: this.verdicts.get(stream)?.get(q) ?? [] });
  }

  /** Who's at the table now: the GM, and each player let in, whether their Ballad is running and their Play window is on the table. */
  people(): TablePerson[] {
    const now = this.now();
    return [
      { user: this.me, name: this.deps.name, role: 'gm', here: !this.closed, watching: this.deps.watching?.() ?? false, you: true },
      ...Object.entries(this.state.people).map(([user, p]): TablePerson => {
        const seen = this.presence.get(user);
        const here = Boolean(seen && seen.at && now - seen.at < AWAY_AFTER);
        return { user, name: p.name, role: 'player', here, watching: here && Boolean(seen?.watching), you: false };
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
      if (this.closed) return;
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
          const answer = await this.deps.server.admit(this.space, m.user, epoch, await sealFromOwner(this.deps.account, this.keys.get(epoch)!, hello.publicKey, this.space, epoch, m.user));
          if (answer !== 'ok') {
            await this.loadKeys();
            continue;
          }
          people = { ...people, [m.user]: { key: toBase64(hello.publicKey), sign: toBase64(hello.signPublic), name: hello.name, own: toBase64(newPlayerKey()) } };
          added.push({ user: m.user, name: hello.name });
        }
      }
      const admitted = new Set(members.filter((m) => m.admitted && m.role === 'player').map((m) => m.user));
      for (const a of added) admitted.add(a.user);
      // Into the campaign's players (its GM can take them out there, as anybody).
      if (added.length && world) {
        const tabletop = { ...world.tabletop, members: [...(world.tabletop?.members ?? []).filter((x) => !added.some((a) => a.user === x.accountId)), ...added.map((a) => ({ accountId: a.user, name: a.name, online: true }))] };
        const change: TableChange = { collection: 'worlds', id: this.worldId, record: { ...world, tabletop, updatedAt: new Date(this.now()).toISOString() } };
        applyChanges(this.records!, [JSON.parse(JSON.stringify(change)) as TableChange]);
        this.deps.mine([change]);
        for (const a of added) inCampaign.add(a.user);
      }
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
      this.state = { ...this.state, people };
      this.deps.keep(this.state);
      if (gone) await this.newKey();
      await this.signRoster();
      this.deps.told?.();
    }).then(() => (this.dirtyAfterUpkeep ? this.publish(this.dirtyAfterUpkeep === 'all') : undefined)).finally(() => (this.dirtyAfterUpkeep = null));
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
      const answer = await this.deps.server.rotateKey(this.space, epoch, to.filter((t) => t.sealed) as { user: string; sealed: Bytes }[]);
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
    const members: RosterEntry[] = [{ user: this.me, key: toBase64(this.deps.account.publicKey), sign: toBase64(this.deps.account.signPublic), role: 'gm', name: this.deps.name }, ...Object.entries(this.state.people).map(([user, p]) => ({ user, key: p.key, sign: p.sign, role: 'player' as const, name: p.name }))];
    const epoch = this.epoch();
    const was = this.roster;
    if (was && was.epoch === epoch && rosterPrint(epoch, was.members) === rosterPrint(epoch, members)) return;
    this.roster = { epoch, n: was && was.epoch === epoch ? was.n + 1 : 1, members };
    this.dirtyAfterUpkeep ??= 'some';
  }

  /** What the GM's windows show of the table. */
  status(): Pick<OnlineCampaign, 'people' | 'invites'> {
    const at = new Map(this.people().map((p) => [p.user, p]));
    const people: OnlinePerson[] = [...Object.entries(this.state.people).map(([user, p]) => ({ user, name: p.name, state: 'in' as const, here: at.get(user)?.here ?? false, watching: at.get(user)?.watching ?? false })), ...[...this.waiting].filter(([u]) => !this.state.people[u]).map(([user, name]) => ({ user, name, state: 'waiting' as const }))];
    return { people, invites: Object.keys(this.state.invites).length || this.inviteCount };
  }

  /** Stops (signed out, the app closing): nothing more is sent. The table stays: players see the last published state. */
  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.retry) clearTimeout(this.retry);
    if (this.beating) clearInterval(this.beating);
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
