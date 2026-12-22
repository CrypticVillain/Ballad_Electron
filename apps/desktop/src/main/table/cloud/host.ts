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
 *   beat()                "the GM is here", every few seconds while this runs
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
import { onlineView, renamed, TABLE_AUDIENCE } from '../referee';
import { applyChanges, type VaultFile } from '../transport';
import { openRoster, rosterPrint, sealRoster, type Roster, type RosterEntry } from './roster';
import { linkKeys, newPlayerKey, openKeys, openSigned, sealCard, sealLiveFrame, sealOwn, sealPlayerKey, sealSigned } from './sealing';
import { BATCH_MOST, type RecordPut, type TableChannel, type TableServer } from './server';

/** What the GM's computer keeps of a campaign online (in the keychain: main/table/online.ts). */
export type HostState = {
  space: string;
  worldId: string;
  /** Invite links made here: their secrets, by invite id. */
  invites: Record<string, string>;
  /** The players let in: their public keys as their hello gave them, their name, and their own key (base64). */
  people: Record<string, { key: string; sign: string; name: string; own: string }>;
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
  now?(): number;
};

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

  private constructor(
    private readonly deps: HostDeps,
    public state: HostState,
  ) {}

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
    this.channel = this.deps.server.channel(this.space);
    this.channel.join((m) => {
      if (m.event === 'people') void this.upkeep().catch(() => {});
    });
    await this.upkeep();
    await this.publish();
    this.beat();
    this.beating = setInterval(() => this.beat(), HERE_EVERY);
    this.beating.unref?.();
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
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.publish().catch((error: unknown) => console.error('Publishing the table failed:', error));
    }, 120);
    this.timer.unref?.();
  }

  /** (For tests: everything changed has been published.) */
  async settle(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      await this.publish();
    }
    await this.line;
  }

  private players(): string[] {
    return (this.roster?.members ?? []).filter((m) => m.role === 'player').map((m) => m.user);
  }

  /** What each audience may see now, record by record (referee.ts onlineView), the GM's local account as their Monospace one. */
  private views(): Map<string, Map<string, unknown>> {
    const out = new Map<string, Map<string, unknown>>();
    const flat = (audience: string) => {
      const view = onlineView(this.records, this.worldId, audience);
      const m = new Map<string, unknown>();
      for (const [collection, list] of Object.entries(renamed(view ?? {}, this.deps.local, this.me))) for (const [id, record] of Object.entries(list)) m.set(`${collection}/${id}`, record);
      return m;
    };
    const table = flat(TABLE_AUDIENCE);
    table.set('meta/vault', { version: this.records?.version ?? 1 });
    out.set('table', table);
    for (const player of this.players()) {
      const theirs = flat(player);
      const own = new Map<string, unknown>();
      for (const [key, record] of theirs) if (!table.has(key) || JSON.stringify(table.get(key)) !== JSON.stringify(record)) own.set(key, record);
      out.set(player, own);
    }
    return out;
  }

  /**
   * Publishes what changed since last time: each record that's new, changed or gone (a record saying it's gone: the
   * server can't take anything off anybody's table) for its audience, sealed with that audience's key and signed;
   * then the same, live, to whoever's listening. `all`: everything again (with a new key).
   */
  publish(all = false): Promise<void> {
    return this.inLine(async () => {
      if (this.closed || !this.records) return;
      const views = this.views();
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
    });
  }
  private rosterSent = '';

  /** What was just written, live: one message for each audience, sealed with its key and signed, with each record's id and version. */
  private async sendLive(written: { audience: string; id: string; base: number; change?: TableChange }[]) {
    if (!this.channel) return;
    const by = new Map<string, { rid: string; version: number; change: TableChange }[]>();
    for (const w of written) if (w.change) by.set(w.audience, [...(by.get(w.audience) ?? []), { rid: w.id, version: w.base, change: w.change }]);
    for (const [audience, list] of by) {
      const data = { m: tableMessage({ type: 'records', to: audience, changes: list.map((x) => x.change) }), ver: list.map((x) => [x.rid, x.version]), at: this.now() };
      if (JSON.stringify(data).length > LIVE_MOST) continue;
      const keys = this.audienceKeys(audience);
      const frame = await sealLiveFrame(this.deps.account, keys, audience === 'table' ? this.epoch() : 1, this.space, 'view', audience, this.session, ++this.count, data);
      await this.channel.send('view', frame);
    }
  }

  private now = () => this.deps.now?.() ?? Date.now();

  /** Says the GM is here (their Ballad is running), signed and sealed with the table's key. */
  beat(): void {
    if (this.closed || !this.channel) return;
    void sealLiveFrame(this.deps.account, this.keys, this.epoch(), this.space, 'here', 'table', this.session, ++this.count, { at: this.now() })
      .then((frame) => this.channel?.send('here', frame))
      .catch(() => {});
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
    const people: OnlinePerson[] = [...Object.entries(this.state.people).map(([user, p]) => ({ user, name: p.name, state: 'in' as const })), ...[...this.waiting].filter(([u]) => !this.state.people[u]).map(([user, name]) => ({ user, name, state: 'waiting' as const }))];
    return { people, invites: Object.keys(this.state.invites).length || this.inviteCount };
  }

  /** Stops (signed out, the app closing): nothing more is sent. The table stays: players see the last published state. */
  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.beating) clearInterval(this.beating);
    this.channel?.leave();
    this.channel = null;
  }

  /** Takes the campaign offline: its table goes, with everything published, for everyone. */
  async stop(): Promise<void> {
    this.close();
    await this.deps.server.deleteSpace(this.space);
    this.deps.keep(null);
  }
}
