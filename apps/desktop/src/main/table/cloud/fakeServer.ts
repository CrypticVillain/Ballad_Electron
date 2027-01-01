/**
 * fakeServer.ts — a made-up cloud in memory for the table's tests: what the
 * suite's migration 0038 (`ballad`) does, for several people at once, and its
 * live channel. It keeps 0038's rules where the table can tell: only a GM
 * writes records, a newcomer waits (reads and hears nothing) until let in, a
 * player reads the table's records and their own, a channel is heard only by
 * the people let in (checked as they join, as Realtime does). Phase 10: the
 * channel's topics as the suite's 0045 has them (the table's, one person's,
 * the referees': who hears each and who speaks on it), every message counted
 * as Supabase counts it (`counted`), and a write that tells nobody (`quiet`).
 * It can be taken
 * offline (`down`) to see what a computer does without it. Phase 5: each
 * person's own records and files (what syncs between their computers), theirs
 * alone, each record written only over the version it was made from.
 *
 * Patterned on Libretto's main/cloud/fakeServer.ts (December 2026). The real
 * one is tested by the suite's supabase/tests/ballad_security.test.sql.
 */
import { randomUUID } from 'node:crypto';
import { tokenHash, type Bytes } from '../../../shared/cloud/seal';
import { OWN_RECORDS_MOST, PLAYER_FILES_MOST, TABLE_FILES_MOST, TABLE_RECORDS_MOST } from '../../../shared/table/media';
import type { AppStorage } from '../../../shared/cloud/storage';
import { FakeProjects } from '../../sync/fakeCloud';
import { RateLimited, ROLL } from './live';
import { CloudError, GM_TOPIC, REFEREE_AUDIENCE, type ChannelEvent, type Hears, type FileAt, type MemberRow, type OwnRow, type RecordRow, type RefereeRow, type Standing, type TableChannel, type TableRole, type TableServer } from './server';

type Member = { role: TableRole; admitted: boolean; hello: Bytes | null; cogm?: boolean };
type Space = { owner: string; epoch: number; cogmRemoves?: boolean; members: Map<string, Member>; keys: Map<string, Bytes> };
/** A file in somebody's cloud trash (0051): `name`, its own in their account. */
type InTrash = { id: string; app: string; name: string; size: number; title: string | null; sealed: Bytes; note: Bytes | null; at: number; asked: boolean; taken: string | null };
type Invite = { space: string; hash: string; card: Bytes; uses: number; most: number | null; expires: number | null };
type Row = RecordRow & { tx: number };
/**
 * Somebody listening on a table's channel: who, which connection of theirs (one for each computer: what one says, their
 * other computers hear), and on which topics ('table', their own id, GM_TOPIC).
 */
type Listener = { as?: string; user: string; conn: string; topics: Set<string>; heard: (m: ChannelEvent) => void };
/** The table's own topic (everyone let in). */
const TABLE_TOPIC = 'table';
/** A live message as it went: on which topic of which table, from whom. */
export type Wired = { space: string; topic: string; from: string; event: string; payload: unknown };

const copy = (b: Bytes): Bytes => new Uint8Array(b);
/** A file's place, as 0038's Storage rules take it: "<space>/<table or a player's id>/<32 hex>". */
const fileAt = (space: string, at: FileAt): FileAt => {
  if (!/^[0-9a-f-]{36}$/.test(space) || !(at.audience === 'table' || /^[0-9a-f-]{36}$/.test(at.audience)) || !/^[0-9a-f]{32}$/.test(at.name)) throw new CloudError('other', 'Not a file’s place');
  return at;
};
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/**
 * A slow, lossy network (phase 6), for the tests of many players: each live message reaches each listener after
 * `latency` ms and up to `jitter` more, is lost on the way with the chance `drop`, and with the chance `reorder` is held
 * back long enough to come after the ones sent after it; each call takes `latency` (and up to `jitter`) each way, and
 * fails as if the connection dropped with the chance `callDrop`. `random`: a seeded one, so a run can be had again.
 */
export type FakeNetwork = { latency: number; jitter: number; drop: number; reorder: number; callDrop?: number; random: () => number };

/** A seeded random number (mulberry32): the same seed, the same run. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class FakeTableCloud {
  readonly spaces = new Map<string, Space>();
  readonly invites = new Map<string, Invite>();
  readonly records = new Map<string, Map<string, Row>>();
  /** Sealed files (phase 4), by "<space>/<audience>/<name>", as Storage's bucket keeps them. */
  readonly files = new Map<string, Bytes>();
  /** Each person's own records (phase 5), by person, then id; and their own files, by person, then name. */
  readonly own = new Map<string, Map<string, OwnRow & { tx: number }>>();
  readonly ownFiles = new Map<string, Map<string, Bytes>>();
  /** Everybody's synced projects (the suite's 0061). */
  readonly projects = new FakeProjects();
  /** Each person's cloud trash (every app's), and how long they keep it: for every app, and those with a time of their own. */
  readonly trashed = new Map<string, InTrash[]>();
  readonly keep = new Map<string, { days: number; apps: Map<string, number> }>();
  /** How long a person's own file has been there, in seconds, by "<person>/<name>", when a test says so. */
  readonly ages = new Map<string, number>();
  /** Whether the database has 0047 (a Co-GM whose computer runs the table deletes its files): false, as before it. */
  coGmDeletes = true;
  /**
   * The room: the most a file may be, a table's files (0052), all of a person's cloud storage (0051: their tables', their
   * own and their trash together), a player's at a table; and the sealed records a table and a person may keep (0045).
   */
  limits = { file: 50 * 1024 * 1024, table: TABLE_FILES_MOST, account: 5 * 1024 ** 3, player: PLAYER_FILES_MOST, records: TABLE_RECORDS_MOST, ownRecords: OWN_RECORDS_MOST };
  /** Who's on each table's channel. */
  readonly listening = new Map<string, Set<Listener>>();
  /** Every call, as `<user> <call>`. */
  readonly calls: string[] = [];
  /** Every live message sent, as it went (what a network carries: what the server could see), and on which topic. */
  readonly wire: Wired[] = [];
  /** Taken offline: every call fails, and nothing's passed on. */
  down = false;
  /** People whose computers can't reach it just now (their connection dropped): their calls fail, and nothing reaches them or comes from them. */
  readonly cut = new Set<string>();
  /** How far the server's clock is from this computer's (ms): its time() says so. */
  skew = 0;
  /** The network between the computers and the cloud (phase 6): null, at once and never lost. */
  net: FakeNetwork | null = null;
  /** Which of each table's GM's computers runs it (phase 6): 0038's ballad.referees. */
  readonly referees = new Map<string, RefereeRow>();
  /**
   * Realtime's rate (issue: the channel's rate measured, not guessed): at most `perSecond` messages from one person in any
   * second; more are refused (RateLimited), as Realtime refuses them. Null: no limit. `refused` counts them.
   */
  rate: { perSecond: number } | null = null;
  rateRefused = 0;
  private sentTimes = new Map<string, number[]>();
  /** Live messages on their way (the network's delay): passed on when the tests wait for them (`delivered`). */
  private inFlight = new Set<Promise<void>>();
  /** (For tests: a live message about to be passed on, which can be held back, or passed on later: false.) */
  passing: ((m: Wired) => boolean) | null = null;
  /**
   * Every message as Supabase counts it (phase 10): one for whoever sent it (a computer's; the server's own notices have
   * no sender to count) and one for each computer that hears it on its topic. What a test adds up to see what a table costs.
   */
  readonly counted: { space: string; topic: string; event: string; from: string | null; n: number }[] = [];
  /**
   * Whether the server tells who's connected as they come and go (Realtime's presence; live.ts Roll), a message to each
   * computer there. Off by default: the tests that don't ask for it are of a table without it (older Ballads).
   */
  rolls = false;
  /** (For tests: from now on, starting with who's connected already.) */
  tellWho() {
    this.rolls = true;
    for (const space of this.listening.keys()) this.roll(space);
  }
  private roll(space: string) {
    if (!this.rolls) return;
    this.tell(space, ROLL, null, { s: [...(this.listening.get(space) ?? [])].flatMap((l) => (l.as ? [l.as] : [])) });
  }
  private tx = 0;
  private conns = 0;

  /** (For tests: passes a live message on now, as the channel would have, to everyone on its topic but its sender.) */
  pass(m: Omit<Wired, 'topic'> & { topic?: string }) {
    this.tell(m.space, m.event, m.from, m.payload as Record<string, unknown>, null, m.topic ?? TABLE_TOPIC);
  }

  /** (For tests: what was said since `from` (an index into `counted`), added up by event as Supabase counts it.) */
  tally(from = 0): Record<string, number> {
    const by: Record<string, number> = {};
    for (const c of this.counted.slice(from)) by[c.event] = (by[c.event] ?? 0) + c.n;
    return by;
  }

  private tell(space: string, event: string, from: string | null = null, payload: Record<string, unknown> = {}, conn: string | null = null, topic: string = TABLE_TOPIC) {
    if (this.down) return;
    // (Only those listening on that topic. Never back to the connection that said it, as Realtime's broadcast: the same person's other computer hears it.)
    const hearing = [...(this.listening.get(space) ?? [])].filter((l) => l.topics.has(topic) && !((conn !== null ? l.conn === conn : l.user === from) || this.cut.has(l.user)));
    this.counted.push({ space, topic, event, from, n: (from === null ? 0 : 1) + hearing.length });
    for (const l of hearing) {
      const net = this.net;
      if (!net) {
        l.heard({ event, payload: json(payload) });
        continue;
      }
      // (A slow network: late, now and then lost, now and then after what was sent after it.)
      if (net.random() < net.drop) continue;
      const late = net.latency + net.random() * net.jitter + (net.random() < net.reorder ? net.latency + net.jitter * 2 + 5 : 0);
      const copy = json(payload);
      const going = new Promise<void>((done) =>
        setTimeout(() => {
          if (!this.down && !this.cut.has(l.user) && this.listening.get(space)?.has(l)) l.heard({ event, payload: copy });
          done();
        }, late),
      );
      this.inFlight.add(going);
      void going.then(() => this.inFlight.delete(going));
    }
  }

  /** (For tests: every live message on its way has arrived, or been lost.) */
  async delivered(): Promise<void> {
    for (let i = 0; i < 10 && this.inFlight.size; i++) await Promise.all([...this.inFlight]);
  }

  /** A table's files' bytes (0038 file_bytes). */
  fileBytes(space: string): number {
    let n = 0;
    for (const [k, b] of this.files) if (k.startsWith(`${space}/`)) n += b.length;
    return n;
  }
  /** The bytes under one folder ("<space>/<audience>/"). */
  folderBytes(prefix: string): number {
    let n = 0;
    for (const [k, b] of this.files) if (k.startsWith(prefix)) n += b.length;
    return n;
  }
  /** A person's cloud storage used (0051 files.room): their tables' files, their own, and their trash. */
  storageUsed(user: string): number {
    const sum = (list: Iterable<number>) => [...list].reduce((n, x) => n + x, 0);
    return sum([...this.spaces].filter(([, s]) => s.owner === user).map(([id]) => this.fileBytes(id))) + sum([...(this.ownFiles.get(user)?.values() ?? [])].map((b) => b.length)) + this.projects.fileBytes(user).bytes + sum((this.trashed.get(user) ?? []).map((t) => t.size));
  }

  /** A table's channel as one person's connection (`conn`: what's said on it never comes back to it), for wire.ts. */
  channelAs(user: string, space: string, conn: string, hears: Hears = {}): TableChannel {
    return (this.as(user) as TableServer & { channel(space: string, hears?: Hears, conn?: string): TableChannel }).channel(space, hears, conn);
  }

  /** The cloud as one person talks to it. */
  as(user: string): TableServer {
    const roleIn = (id: string): TableRole | null => {
      const m = this.spaces.get(id)?.members.get(user);
      return m?.admitted ? m.role : null;
    };
    const gmOf = (id: string): Space => {
      const s = this.spaces.get(id);
      if (!s || roleIn(id) !== 'gm') throw new CloudError('denied', 'Only the table’s GM can do this');
      return s;
    };
    /** The GM, or a player let in whom the GM named Co-GM (0038 is_referee). */
    const isReferee = (id: string): boolean => {
      const m = this.spaces.get(id)?.members.get(user);
      return Boolean(m?.admitted && (m.role === 'gm' || m.cogm));
    };
    const refereeOf = (id: string): Space => {
      const s = this.spaces.get(id);
      if (!s || !isReferee(id)) throw new CloudError('denied', 'Only the table’s GM or a Co-GM can do this');
      return s;
    };
    const standing = (id: string): Standing => {
      const m = this.spaces.get(id)?.members.get(user);
      return !m ? null : m.admitted ? m.role : 'waiting';
    };
    /** The GM, or a Co-GM whose computer runs the table now (0040: they took it last, and `term` is its term). */
    const runs = (id: string, term?: number): boolean => {
      if (roleIn(id) === 'gm') return true;
      const r = this.referees.get(id);
      return isReferee(id) && r?.user === user && (term === undefined || r.term === term);
    };
    /** Whether a write from the computer with `term` may go (0038: none has taken the table yet, or it's this one's). */
    const referees = (id: string, term: number | undefined) => {
      const r = this.referees.get(id);
      return !r || r.term === term;
    };
    const findInvite = async (token: string) => {
      const hash = await tokenHash(token);
      return [...this.invites].find(([, i]) => i.hash === hash && (i.expires === null || i.expires > Date.now()) && (i.most === null || i.uses < i.most)) ?? null;
    };
    const trash = () => this.trashed.get(user) ?? [];
    const keeping = () => this.keep.get(user) ?? { days: 7, apps: new Map<string, number>() };
    const server: TableServer = {
      me: user,
      spaces: async () => [...this.spaces].flatMap(([id, s]) => (s.members.has(user) ? [{ id, owner: s.owner, epoch: s.epoch, role: s.members.get(user)!.role, admitted: s.members.get(user)!.admitted, cogm: s.members.get(user)!.cogm === true }] : [])),
      createSpace: async (id, key, hello) => {
        if (this.spaces.has(id)) return 'exists';
        this.spaces.set(id, { owner: user, epoch: 1, members: new Map([[user, { role: 'gm', admitted: true, hello }]]), keys: new Map([[`${user} 1`, copy(key)]]) });
        return 'ok';
      },
      deleteSpace: async (id) => {
        if (this.spaces.get(id)?.owner !== user) return false;
        this.tell(id, 'people');
        // (0052: its files go with it.)
        for (const k of [...this.files.keys()]) if (k.startsWith(`${id}/`)) this.files.delete(k);
        this.spaces.delete(id);
        this.records.delete(id);
        this.referees.delete(id);
        for (const [k, i] of this.invites) if (i.space === id) this.invites.delete(k);
        return true;
      },
      keys: async (id) => [...(this.spaces.get(id)?.keys ?? [])].flatMap(([k, sealed]) => (k.startsWith(`${user} `) ? [{ epoch: Number(k.split(' ')[1]), sealed: copy(sealed) }] : [])),
      members: async (id) => {
        const s = this.spaces.get(id);
        if (!s) return [];
        // (The people let in see everybody; a newcomer, only themselves.)
        const all = roleIn(id) !== null;
        return [...s.members].filter(([u]) => all || u === user).map(([u, m]): MemberRow => ({ user: u, role: m.role, admitted: m.admitted, hello: m.hello && copy(m.hello), cogm: m.cogm === true }));
      },
      createInvite: async ({ id, space, hash, card, days, uses }) => {
        gmOf(space);
        if (!/^[0-9a-f]{64}$/.test(hash)) throw new CloudError('other', 'Not a token’s hash');
        this.invites.set(id, { space, hash, card: copy(card), uses: 0, most: uses, expires: days === null ? null : Date.now() + days * 86_400_000 });
        return 'ok';
      },
      deleteInvite: async (id) => {
        const i = this.invites.get(id);
        if (!i || roleIn(i.space) !== 'gm') return false;
        return this.invites.delete(id);
      },
      invites: async (space) => (roleIn(space) === 'gm' ? [...this.invites].filter(([, i]) => i.space === space).map(([id, i]) => ({ id, uses: i.uses })) : []),
      peekInvite: async (token) => {
        const found = await findInvite(token);
        if (!found) return null;
        const [invite, i] = found;
        return { space: i.space, invite, owner: this.spaces.get(i.space)!.owner, card: copy(i.card), mine: standing(i.space) };
      },
      acceptInvite: async (token) => {
        const found = await findInvite(token);
        if (!found) throw new CloudError('gone', 'This invite has stopped working');
        const [invite, i] = found;
        const s = this.spaces.get(i.space)!;
        if (!s.members.has(user)) {
          s.members.set(user, { role: 'player', admitted: false, hello: null });
          i.uses++;
          this.tell(i.space, 'people');
        }
        return { space: i.space, invite, mine: standing(i.space) };
      },
      sayHello: async (id, hello) => {
        const m = this.spaces.get(id)?.members.get(user);
        if (!m) throw new CloudError('denied', 'You’re not at this table');
        m.hello = copy(hello);
        this.tell(id, 'people');
      },
      admit: async (id, who, epoch, sealed, term) => {
        const s = refereeOf(id);
        if (!referees(id, term)) return 'referee_changed';
        // (0040: a Co-GM lets people in only from the computer that runs the table.)
        if (!runs(id, term)) throw new CloudError('denied', 'Only the computer that runs the table lets people in');
        if (s.epoch !== epoch) return 'key_changed';
        const m = s.members.get(who);
        if (!m || m.role !== 'player') throw new CloudError('gone', 'Nobody by that id is at this table');
        m.admitted = true;
        s.keys.set(`${who} ${epoch}`, copy(sealed));
        this.tell(id, 'people');
        return 'ok';
      },
      removeMember: async (id, who) => {
        const s = this.spaces.get(id);
        if (!s) throw new CloudError('denied', 'Only the table’s GM can take people out');
        const m = s.members.get(who);
        // (0040: a Co-GM whose computer runs the table, if the GM allowed it, and never another Co-GM.)
        const coGm = roleIn(id) !== 'gm' && who !== user && s.cogmRemoves === true && runs(id) && m?.role === 'player' && !m.cogm;
        if (roleIn(id) !== 'gm' && who !== user && !coGm) throw new CloudError('denied', 'Only the table’s GM can take people out');
        if (!m || m.role !== 'player') return false;
        s.members.delete(who);
        for (const k of [...s.keys.keys()]) if (k.startsWith(`${who} `)) s.keys.delete(k);
        for (const k of [...(this.records.get(id)?.keys() ?? [])]) if (k.startsWith(`${who}/`)) this.records.get(id)!.delete(k);
        this.tell(id, 'people');
        return true;
      },
      setCoGmRemoves: async (id, on) => {
        gmOf(id).cogmRemoves = on;
      },
      rotateKey: async (id, from, keys, term) => {
        const s = refereeOf(id);
        if (!referees(id, term)) return 'referee_changed';
        if (!runs(id, term)) throw new CloudError('denied', 'Only the computer that runs the table changes its key');
        if (s.epoch !== from) return 'key_changed';
        const inNow = [...s.members].filter(([, m]) => m.admitted).map(([u]) => u).sort();
        if (inNow.join() !== keys.map((k) => k.user).sort().join()) return 'people_changed';
        for (const k of keys) s.keys.set(`${k.user} ${from + 1}`, copy(k.sealed));
        s.epoch = from + 1;
        this.tell(id, 'people');
        return 'ok';
      },
      putRecords: async (id, epoch, list, term, state, quiet) => {
        const s = refereeOf(id);
        // (A Co-GM writes only once they've taken the table: 0038.)
        if (roleIn(id) !== 'gm' && !this.referees.has(id)) throw new CloudError('denied', 'Take the table first');
        // (Only the computer that runs the table now writes: 0038 put_records checks its term.)
        if (!referees(id, term)) return { refereeChanged: this.referees.get(id)!.term };
        if (s.epoch !== epoch) return { keyChanged: s.epoch };
        if (state && state.length > 1024 * 1024) throw new CloudError('other', 'Not a referee’s state');
        if (list.length > 500) throw new CloudError('other', 'Not a batch of records');
        const rows = this.records.get(id) ?? new Map<string, Row>();
        this.records.set(id, rows);
        const written: Record<string, number> = {};
        const refused: string[] = [];
        // (0038 max_bytes: a write that would take the table's records past their room is refused whole.)
        let bytes = 0;
        for (const row of rows.values()) bytes += row.sealed.length;
        for (const r of list) if ((rows.get(`${r.audience}/${r.id}`)?.version ?? 0) === r.base) bytes += r.sealed.length - (rows.get(`${r.audience}/${r.id}`)?.sealed.length ?? 0);
        if (bytes > this.limits.records) throw new CloudError('other', 'This table is full');
        this.tx++;
        for (const r of list) {
          const audienceOk = r.audience === 'table' || r.audience === REFEREE_AUDIENCE || (s.members.get(r.audience)?.role === 'player' && s.members.get(r.audience)!.admitted);
          if (!audienceOk) throw new CloudError('other', 'Not an audience at this table');
          if (!/^[0-9a-f]{32}$/.test(r.id)) throw new CloudError('other', 'Not a record id');
          // (0038: a record is at most 2 MB, sealed.)
          if (r.sealed.length > 2 * 1024 * 1024) throw new CloudError('other', 'Not a record');
          const key = `${r.audience}/${r.id}`;
          const now = rows.get(key)?.version ?? 0;
          if (now !== r.base) {
            refused.push(key);
            continue;
          }
          rows.set(key, { audience: r.audience, id: r.id, sealed: copy(r.sealed), version: now + 1, epoch, tx: this.tx });
          written[key] = now + 1;
        }
        if (state) this.referees.get(id)!.state = copy(state);
        // (0045: a quiet write tells nobody; the computer that wrote it says it live.)
        if (Object.keys(written).length && !quiet) this.tell(id, 'records');
        return { written, refused };
      },
      referee: async (id) => {
        refereeOf(id);
        const r = this.referees.get(id);
        return r ? { computer: r.computer, term: r.term, state: r.state && copy(r.state), user: r.user ?? null } : null;
      },
      takeTable: async (id, computer) => {
        refereeOf(id);
        if (!/^[0-9a-f-]{36}$/.test(computer)) throw new CloudError('other', 'Not a computer’s id');
        const was = this.referees.get(id);
        const term = (was?.term ?? 0) + 1;
        this.referees.set(id, { computer, term, state: was?.state ?? null, user });
        this.tell(id, 'referee');
        return term;
      },
      setCoGm: async (id, who, on) => {
        gmOf(id);
        const m = this.spaces.get(id)!.members.get(who);
        if (!m || m.role !== 'player' || !m.admitted) return false;
        m.cogm = on;
        this.tell(id, 'people');
        return true;
      },
      time: async () => Date.now() + this.skew,
      pushOwn: async (list) => {
        if (list.length > 500) throw new CloudError('other', 'Not a batch of records');
        const rows = this.own.get(user) ?? new Map<string, OwnRow & { tx: number }>();
        this.own.set(user, rows);
        const written: Record<string, number> = {};
        const refused: string[] = [];
        // (0038 max_own_bytes.)
        let bytes = 0;
        for (const row of rows.values()) bytes += row.sealed.length;
        for (const r of list) if ((rows.get(r.id)?.version ?? 0) === r.base) bytes += r.sealed.length - (rows.get(r.id)?.sealed.length ?? 0);
        if (bytes > this.limits.ownRecords) throw new CloudError('other', 'Your account is full');
        this.tx++;
        for (const r of list) {
          if (!/^[0-9a-f]{32}$/.test(r.id) || !(r.sealed.length >= 29)) throw new CloudError('other', 'Not a record');
          const now = rows.get(r.id)?.version ?? 0;
          if (now !== r.base) {
            refused.push(r.id);
            continue;
          }
          rows.set(r.id, { id: r.id, sealed: copy(r.sealed), version: now + 1, tx: this.tx });
          written[r.id] = now + 1;
        }
        return { written, refused };
      },
      pullOwn: async (cursor) => {
        const after = typeof cursor === 'number' ? cursor : 0;
        const rows = [...(this.own.get(user)?.values() ?? [])].filter((r) => r.tx > after).sort((a, b) => a.tx - b.tx);
        return { records: rows.map(({ tx: _tx, ...r }) => ({ ...r, sealed: copy(r.sealed) })), cursor: Math.max(after, ...rows.map((r) => r.tx)) };
      },
      putOwnFile: async (name, sealed) => {
        if (!/^[0-9a-f]{32}$/.test(name)) throw new CloudError('other', 'Not a file’s place');
        if (sealed.length > this.limits.file) return 'full';
        const files = this.ownFiles.get(user) ?? new Map<string, Bytes>();
        this.ownFiles.set(user, files);
        if (files.has(name)) return 'exists';
        if (this.storageUsed(user) + sealed.length > this.limits.account) return 'full';
        files.set(name, copy(sealed));
        return 'ok';
      },
      getOwnFile: async (name) => {
        const b = this.ownFiles.get(user)?.get(name);
        return b ? copy(b) : null;
      },
      deleteOwnFiles: async (names) => {
        for (const name of names) this.ownFiles.get(user)?.delete(name);
      },
      ownFiles: async () => [...(this.ownFiles.get(user) ?? [])].map(([name, b]) => ({ name, size: b.length, age: this.ages.get(`${user}/${name}`) ?? 0 })),
      trashOwnFiles: async (list) => {
        for (const { name, note } of list) {
          const sealed = this.ownFiles.get(user)?.get(name);
          if (note.length > 4096) throw new CloudError('other', 'That note is too long');
          if (!sealed) continue;
          this.ownFiles.get(user)!.delete(name);
          if ((keeping().apps.get('ballad') ?? keeping().days) > 0) this.trashed.set(user, [...trash(), { id: randomUUID(), app: 'ballad', name: `${user}/own/${name}`, size: sealed.length, title: null, sealed, note: copy(note), at: Date.now(), asked: false, taken: null }]);
        }
      },
      ...this.projects.as(user, {
        fits: (size) => size <= this.limits.file && this.storageUsed(user) + size <= this.limits.account,
        trash: (name, sealed, note) => {
          if ((keeping().apps.get('ballad') ?? keeping().days) > 0) this.trashed.set(user, [...trash(), { id: randomUUID(), app: 'ballad', name, size: sealed.length, title: null, sealed, note, at: Date.now(), asked: false, taken: null }]);
        },
      }),
      ownFileRestored: async (id) => {
        const t = trash().find((x) => x.id === id);
        if (!t) return 'gone';
        this.trashed.set(user, trash().filter((x) => x !== t));
        if (t.name.startsWith('project/')) {
          const [, project, , name] = t.name.split('/') as [string, string, string, string];
          const p = this.projects.all.get(project);
          if (!p) return 'gone';
          p.files.set(name, t.sealed);
          return 'kept';
        }
        const files = this.ownFiles.get(user) ?? new Map<string, Bytes>();
        this.ownFiles.set(user, files);
        files.set(t.name.split('/')[2]!, t.sealed);
        return 'kept';
      },
      trashedFile: async (id) => {
        const t = trash().find((x) => x.id === id && x.app === 'ballad');
        return t ? copy(t.sealed) : null;
      },
      storage: async () => {
        const part = (app: string, bytes: number, files: number): AppStorage => {
          const mine = trash().filter((t) => t.app === app);
          return { app, moved: app === 'ballad', bytes, files, trashBytes: mine.reduce((n, t) => n + t.size, 0), trashFiles: mine.length, movingBytes: 0, addedBytes: bytes, addedFiles: files, keepDays: keeping().apps.get(app) ?? null, oldBytes: 0 };
        };
        const own = [...(this.ownFiles.get(user)?.values() ?? [])];
        const tables = [...this.files].filter(([k]) => this.spaces.get(k.split('/')[0]!)?.owner === user).map(([, b]) => b);
        const synced = [...this.projects.all.values()].filter((p) => p.owner === user).flatMap((p) => [...p.files.values()]);
        const ballad = [...own, ...tables, ...synced];
        const apps = [part('ballad', ballad.reduce((n, b) => n + b.length, 0), ballad.length), ...['harmony', 'libretto', 'nocturne', 'overture', 'transpose'].map((a) => part(a, 0, 0))];
        return { plan: { name: 'Testing', bytes: this.limits.account }, used: this.storageUsed(user), files: ballad.length + trash().length, keepDays: keeping().days, apps };
      },
      trash: async () => [...trash()].reverse().map((t) => ({ id: t.id, app: t.app, size: t.size, title: t.title, note: t.note && copy(t.note), deleted: t.at, goes: t.at + (keeping().apps.get(t.app) ?? keeping().days) * 86_400_000, restoring: t.asked })),
      keepPreview: async (days, app) => {
        const going = trash().filter((t) => !t.asked && (app ? t.app === app : !keeping().apps.has(t.app)) && t.at + (days ?? keeping().days) * 86_400_000 <= Date.now());
        return { files: going.length, bytes: going.reduce((n, t) => n + t.size, 0) };
      },
      setKeep: async (days, app) => {
        const now = keeping();
        if (!app) now.days = days!;
        else if (days === null) now.apps.delete(app);
        else now.apps.set(app, days);
        this.keep.set(user, now);
        this.trashed.set(user, trash().filter((t) => t.asked || t.at + (now.apps.get(t.app) ?? now.days) * 86_400_000 > Date.now()));
      },
      emptyTrash: async (app, ids) => {
        const going = trash().filter((t) => !t.asked && (!app || t.app === app) && (!ids || ids.includes(t.id)));
        this.trashed.set(user, trash().filter((t) => !going.includes(t)));
        return { files: going.length, bytes: going.reduce((n, t) => n + t.size, 0) };
      },
      askRestore: async (ids) => {
        for (const t of trash()) if (ids.includes(t.id)) t.asked = true;
      },
      cancelRestore: async (ids) => {
        for (const t of trash()) if (ids.includes(t.id)) [t.asked, t.taken] = [false, null];
      },
      takeRestores: async (device) => {
        const mine = trash().filter((t) => t.app === 'ballad' && t.asked && (t.taken === null || t.taken === device));
        for (const t of mine) t.taken = device;
        return mine.map((t) => ({ id: t.id, name: t.name, size: t.size, note: t.note && copy(t.note) }));
      },
      leaveRestores: async (ids, device) => {
        for (const t of trash()) if (ids.includes(t.id) && t.taken === device) t.taken = null;
      },
      putFile: async (id, at, sealed) => {
        const s = this.spaces.get(id);
        const role = roleIn(id);
        // The GM's or a Co-GM's (0040), for the table or a player let in; a player's own (phase 6), in their own folder.
        const referee = isReferee(id);
        if (!s || !role || (!referee && at.audience !== user)) throw new CloudError('denied', 'Only the table’s GM can do this');
        fileAt(id, at);
        const audienceOk = at.audience === 'table' || (s.members.get(at.audience)?.role === 'player' && s.members.get(at.audience)!.admitted);
        if (!audienceOk) throw new CloudError('denied', 'Not an audience at this table');
        if (sealed.length > this.limits.file) return 'full';
        const key = `${id}/${at.audience}/${at.name}`;
        if (this.files.has(key)) return 'exists';
        if (this.fileBytes(id) + sealed.length > this.limits.table || this.storageUsed(s.owner) + sealed.length > this.limits.account) return 'full';
        if (!referee && this.folderBytes(`${id}/${user}/`) + sealed.length > this.limits.player) return 'full';
        this.files.set(key, copy(sealed));
        return 'ok';
      },
      getFile: async (id, at) => {
        const role = roleIn(id);
        fileAt(id, at);
        if (!role || (!isReferee(id) && at.audience !== 'table' && at.audience !== user)) throw new CloudError('denied', 'Not yours to read');
        const b = this.files.get(`${id}/${at.audience}/${at.name}`);
        return b ? copy(b) : null;
      },
      deleteFiles: async (id, list) => {
        const role = roleIn(id);
        // (0047: a Co-GM whose computer runs the table deletes what the GM's would.)
        const any = role === 'gm' || (this.coGmDeletes && runs(id));
        if (!role || (!any && list.some((at) => at.audience !== user))) throw new CloudError('denied', 'Only the table’s GM can do this');
        for (const at of list) this.files.delete(`${id}/${fileAt(id, at).audience}/${at.name}`);
      },
      deletesFiles: async (id) => {
        if (roleIn(id) === 'gm') return true;
        // (A database without 0047 has no such function.)
        if (!this.coGmDeletes) throw new CloudError('other', 'Could not find the function ballad.deletes_files');
        return runs(id);
      },
      files: async (id) => {
        refereeOf(id);
        return [...this.files].filter(([k]) => k.startsWith(`${id}/`)).map(([k, b]) => ({ audience: k.split('/')[1]!, name: k.split('/')[2]!, size: b.length }));
      },
      room: async (id) => {
        const s = refereeOf(id);
        const used = this.fileBytes(id);
        const all = this.storageUsed(s.owner);
        // (0052: a Co-GM is told only what's left of the GM's storage.)
        return s.owner === user ? { used, most: this.limits.table, gmUsed: all, gmMost: this.limits.account } : { used, most: this.limits.table, gmUsed: used, gmMost: used + Math.max(0, this.limits.account - all) };
      },
      pullRecords: async (id, cursor) => {
        const role = roleIn(id);
        if (!role) throw new CloudError('denied', 'You’re not at this table');
        const after = typeof cursor === 'number' ? cursor : 0;
        const all = isReferee(id);
        const rows = [...(this.records.get(id)?.values() ?? [])].filter((r) => r.tx > after && (all || r.audience === 'table' || r.audience === user)).sort((a, b) => a.tx - b.tx);
        return { records: rows.map(({ tx: _tx, ...r }) => ({ ...r, sealed: copy(r.sealed) })), cursor: Math.max(after, ...rows.map((r) => r.tx)) };
      },
      channel: (id: string, hears: Hears = {}, conn: string = `${user} ${++this.conns}`) => {
        let me: Listener | null = null;
        const channel: TableChannel = {
          join: (heard, status) => {
            // (Checked as you join, as Realtime does: a newcomer, or somebody not at the table, hears nothing.)
            if (this.down || roleIn(id) === null) return status?.(false);
            // (0045: your own topic is yours to hear; the referees', only the GM's and the Co-GMs'.)
            const topics = new Set([TABLE_TOPIC, ...(hears.mine ? [user] : []), ...(hears.gm && isReferee(id) ? [GM_TOPIC] : [])]);
            me = { user, conn, topics, heard, ...(hears.as ? { as: hears.as } : {}) };
            const set = this.listening.get(id) ?? new Set<Listener>();
            set.add(me);
            this.listening.set(id, set);
            status?.(true);
            this.roll(id);
          },
          send: async (event, payload, _key, to) => {
            const topic = to ?? TABLE_TOPIC;
            // (wire.ts says for a connection that listens elsewhere: still only somebody at the table.)
            if ((!me && !(conn.startsWith('say ') && roleIn(id) !== null)) || this.down || this.cut.has(user)) return;
            // (0045, who speaks where: on the referees' topic, anyone let in; on one person's, they, the GM and the Co-GMs.
            // Realtime refuses the rest; nobody hears it.)
            if (topic !== TABLE_TOPIC && (roleIn(id) === null || !(topic === GM_TOPIC || topic === user || isReferee(id)))) return;
            // (Over Realtime's rate: refused, as Realtime refuses it; the sender tries again later.)
            if (this.rate) {
              const t = Date.now();
              const times = (this.sentTimes.get(user) ?? []).filter((x) => t - x < 1000);
              this.sentTimes.set(user, times);
              if (times.length >= this.rate.perSecond) {
                this.rateRefused++;
                throw new RateLimited();
              }
              times.push(t);
            }
            this.wire.push({ space: id, topic, from: user, event, payload: json(payload) });
            if (this.passing && !this.passing({ space: id, topic, from: user, event, payload: json(payload) })) return;
            this.tell(id, event, user, payload, conn.startsWith('say ') ? conn.slice(4) : conn, topic);
          },
          leave: () => {
            const was = me;
            if (me) this.listening.get(id)?.delete(me);
            me = null;
            if (was) this.roll(id);
          },
        };
        return channel;
      },
    };
    // (Offline: every call fails as the real one's would.)
    return new Proxy(server, {
      get: (target, name: keyof TableServer) => {
        const value = target[name];
        if (typeof value !== 'function' || name === 'channel') return value;
        return async (...args: unknown[]) => {
          if (this.down || this.cut.has(user)) throw new CloudError('offline', 'The cloud can’t be reached');
          const net = this.net;
          if (net) {
            await new Promise((r) => setTimeout(r, net.latency + net.random() * net.jitter));
            if (net.random() < (net.callDrop ?? 0)) throw new CloudError('offline', 'The connection dropped');
          }
          this.calls.push(`${user} ${name}`);
          const answer = await (value as (...a: unknown[]) => Promise<unknown>)(...args);
          if (net) await new Promise((r) => setTimeout(r, net.latency + net.random() * net.jitter));
          return answer;
        };
      },
    });
  }

  /**
   * Everything a person could ever have been sent: every record they may pull, every live message on the topics of
   * their tables that they may hear (the table's, their own, and the referees' if they're one), and every file they may
   * read (for "nothing hidden" tests).
   */
  reachable(user: string): { records: RecordRow[]; live: unknown[]; files: { space: string; audience: string; name: string; sealed: Bytes }[] } {
    const files: { space: string; audience: string; name: string; sealed: Bytes }[] = [];
    for (const [k, sealed] of this.files) {
      const [space, audience, name] = k.split('/') as [string, string, string];
      const m = this.spaces.get(space)?.members.get(user);
      if (m?.admitted && (m.role === 'gm' || m.cogm || audience === 'table' || audience === user)) files.push({ space, audience, name, sealed });
    }
    const records: RecordRow[] = [];
    for (const [space, rows] of this.records) {
      const m = this.spaces.get(space)?.members.get(user);
      if (!m?.admitted) continue;
      for (const r of rows.values()) if (m.role === 'gm' || m.cogm || r.audience === 'table' || r.audience === user) records.push(r);
    }
    const hears = (w: Wired) => {
      const m = this.spaces.get(w.space)?.members.get(user);
      return Boolean(m?.admitted) && (w.topic === TABLE_TOPIC || w.topic === user || (w.topic === GM_TOPIC && (m!.role === 'gm' || m!.cogm === true)));
    };
    return { records, files, live: this.wire.filter((w) => hears(w) && w.from !== user).map((w) => w.payload) };
  }
}
