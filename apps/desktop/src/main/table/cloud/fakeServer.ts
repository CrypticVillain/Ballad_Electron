/**
 * fakeServer.ts — a made-up cloud in memory for the table's tests: what the
 * suite's migration 0038 (`ballad`) does, for several people at once, and its
 * live channel. It keeps 0038's rules where the table can tell: only a GM
 * writes records, a newcomer waits (reads and hears nothing) until let in, a
 * player reads the table's records and their own, a channel is heard only by
 * the people let in (checked as they join, as Realtime does). It can be taken
 * offline (`down`) to see what a computer does without it. Phase 5: each
 * person's own records and files (what syncs between their computers), theirs
 * alone, each record written only over the version it was made from.
 *
 * Patterned on Libretto's main/cloud/fakeServer.ts (December 2026). The real
 * one is tested by the suite's supabase/tests/ballad_security.test.sql.
 */
import { tokenHash, type Bytes } from '../../../shared/cloud/seal';
import { GM_FILES_MOST, OWN_FILES_MOST, TABLE_FILES_MOST } from '../../../shared/table/media';
import { CloudError, type ChannelEvent, type FileAt, type MemberRow, type OwnRow, type RecordRow, type Standing, type TableChannel, type TableRole, type TableServer } from './server';

type Member = { role: TableRole; admitted: boolean; hello: Bytes | null };
type Space = { owner: string; epoch: number; members: Map<string, Member>; keys: Map<string, Bytes> };
type Invite = { space: string; hash: string; card: Bytes; uses: number; most: number | null; expires: number | null };
type Row = RecordRow & { tx: number };
type Listener = { user: string; heard: (m: ChannelEvent) => void };

const copy = (b: Bytes): Bytes => new Uint8Array(b);
/** A file's place, as 0038's Storage rules take it: "<space>/<table or a player's id>/<32 hex>". */
const fileAt = (space: string, at: FileAt): FileAt => {
  if (!/^[0-9a-f-]{36}$/.test(space) || !(at.audience === 'table' || /^[0-9a-f-]{36}$/.test(at.audience)) || !/^[0-9a-f]{32}$/.test(at.name)) throw new CloudError('other', 'Not a file’s place');
  return at;
};
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export class FakeTableCloud {
  readonly spaces = new Map<string, Space>();
  readonly invites = new Map<string, Invite>();
  readonly records = new Map<string, Map<string, Row>>();
  /** Sealed files (phase 4), by "<space>/<audience>/<name>", as Storage's bucket keeps them. */
  readonly files = new Map<string, Bytes>();
  /** Each person's own records (phase 5), by person, then id; and their own files, by person, then name. */
  readonly own = new Map<string, Map<string, OwnRow & { tx: number }>>();
  readonly ownFiles = new Map<string, Map<string, Bytes>>();
  /** Tables deleted with files still there (0038's ballad.deleted_spaces): space → its GM. The nightly function empties them (`nightly`). */
  readonly deletedSpaces = new Map<string, string>();
  /** 0038's room: the most a file may be (the bucket's limit), a table's files, and all of one GM's tables' together. */
  limits = { file: 50 * 1024 * 1024, table: TABLE_FILES_MOST, gm: GM_FILES_MOST, own: OWN_FILES_MOST };
  /** Who's on each table's channel. */
  readonly listening = new Map<string, Set<Listener>>();
  /** Every call, as `<user> <call>`. */
  readonly calls: string[] = [];
  /** Every live message sent, as it went (what a network carries: what the server could see). */
  readonly wire: { space: string; from: string; event: string; payload: unknown }[] = [];
  /** Taken offline: every call fails, and nothing's passed on. */
  down = false;
  /** People whose computers can't reach it just now (their connection dropped): their calls fail, and nothing reaches them or comes from them. */
  readonly cut = new Set<string>();
  /** How far the server's clock is from this computer's (ms): its time() says so. */
  skew = 0;
  /** (For tests: a live message about to be passed on, which can be held back, or passed on later: false.) */
  passing: ((m: { space: string; from: string; event: string; payload: unknown }) => boolean) | null = null;
  private tx = 0;

  /** (For tests: passes a live message on now, as the channel would have, to everyone on it but its sender.) */
  pass(m: { space: string; from: string; event: string; payload: unknown }) {
    this.tell(m.space, m.event, m.from, m.payload as Record<string, unknown>);
  }

  private tell(space: string, event: string, from: string | null = null, payload: Record<string, unknown> = {}) {
    if (this.down) return;
    for (const l of [...(this.listening.get(space) ?? [])]) if (l.user !== from && !this.cut.has(l.user)) l.heard({ event, payload: json(payload) });
  }

  /** A table's files' bytes (0038 file_bytes). */
  fileBytes(space: string): number {
    let n = 0;
    for (const [k, b] of this.files) if (k.startsWith(`${space}/`)) n += b.length;
    return n;
  }
  /** All of one GM's tables' files, the deleted ones' that are still there included (0038 owner_file_bytes). */
  ownerBytes(owner: string): number {
    const spaces = [...this.spaces].filter(([, s]) => s.owner === owner).map(([id]) => id);
    return [...spaces, ...[...this.deletedSpaces].filter(([, o]) => o === owner).map(([id]) => id)].reduce((n, id) => n + this.fileBytes(id), 0);
  }
  /** The suite's nightly function (delete-due-accounts, emptyBalladSpaces): the files of deleted tables removed, and the list forgotten. How many tables. */
  nightly(): number {
    const done = [...this.deletedSpaces.keys()];
    for (const space of done) {
      for (const k of [...this.files.keys()]) if (k.startsWith(`${space}/`)) this.files.delete(k);
      this.deletedSpaces.delete(space);
    }
    return done.length;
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
    const standing = (id: string): Standing => {
      const m = this.spaces.get(id)?.members.get(user);
      return !m ? null : m.admitted ? m.role : 'waiting';
    };
    const findInvite = async (token: string) => {
      const hash = await tokenHash(token);
      return [...this.invites].find(([, i]) => i.hash === hash && (i.expires === null || i.expires > Date.now()) && (i.most === null || i.uses < i.most)) ?? null;
    };
    const server: TableServer = {
      me: user,
      spaces: async () => [...this.spaces].flatMap(([id, s]) => (s.members.has(user) ? [{ id, owner: s.owner, epoch: s.epoch, role: s.members.get(user)!.role, admitted: s.members.get(user)!.admitted }] : [])),
      createSpace: async (id, key, hello) => {
        if (this.spaces.has(id)) return 'exists';
        this.spaces.set(id, { owner: user, epoch: 1, members: new Map([[user, { role: 'gm', admitted: true, hello }]]), keys: new Map([[`${user} 1`, copy(key)]]) });
        return 'ok';
      },
      deleteSpace: async (id) => {
        if (this.spaces.get(id)?.owner !== user) return false;
        this.tell(id, 'people');
        // (Files can't be deleted with the table's rows: it's written down, and they count toward its GM until the nightly function removes them.)
        if (this.fileBytes(id) > 0 || [...this.files.keys()].some((k) => k.startsWith(`${id}/`))) this.deletedSpaces.set(id, user);
        this.spaces.delete(id);
        this.records.delete(id);
        for (const [k, i] of this.invites) if (i.space === id) this.invites.delete(k);
        return true;
      },
      keys: async (id) => [...(this.spaces.get(id)?.keys ?? [])].flatMap(([k, sealed]) => (k.startsWith(`${user} `) ? [{ epoch: Number(k.split(' ')[1]), sealed: copy(sealed) }] : [])),
      members: async (id) => {
        const s = this.spaces.get(id);
        if (!s) return [];
        // (The people let in see everybody; a newcomer, only themselves.)
        const all = roleIn(id) !== null;
        return [...s.members].filter(([u]) => all || u === user).map(([u, m]): MemberRow => ({ user: u, role: m.role, admitted: m.admitted, hello: m.hello && copy(m.hello) }));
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
      admit: async (id, who, epoch, sealed) => {
        const s = gmOf(id);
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
        if (!s || (roleIn(id) !== 'gm' && who !== user)) throw new CloudError('denied', 'Only the table’s GM can take people out');
        const m = s.members.get(who);
        if (!m || m.role !== 'player') return false;
        s.members.delete(who);
        for (const k of [...s.keys.keys()]) if (k.startsWith(`${who} `)) s.keys.delete(k);
        for (const k of [...(this.records.get(id)?.keys() ?? [])]) if (k.startsWith(`${who}/`)) this.records.get(id)!.delete(k);
        this.tell(id, 'people');
        return true;
      },
      rotateKey: async (id, from, keys) => {
        const s = gmOf(id);
        if (s.epoch !== from) return 'key_changed';
        const inNow = [...s.members].filter(([, m]) => m.admitted).map(([u]) => u).sort();
        if (inNow.join() !== keys.map((k) => k.user).sort().join()) return 'people_changed';
        for (const k of keys) s.keys.set(`${k.user} ${from + 1}`, copy(k.sealed));
        s.epoch = from + 1;
        this.tell(id, 'people');
        return 'ok';
      },
      putRecords: async (id, epoch, list) => {
        const s = gmOf(id);
        if (s.epoch !== epoch) return { keyChanged: s.epoch };
        if (list.length > 500) throw new CloudError('other', 'Not a batch of records');
        const rows = this.records.get(id) ?? new Map<string, Row>();
        this.records.set(id, rows);
        const written: Record<string, number> = {};
        const refused: string[] = [];
        this.tx++;
        for (const r of list) {
          const audienceOk = r.audience === 'table' || (s.members.get(r.audience)?.role === 'player' && s.members.get(r.audience)!.admitted);
          if (!audienceOk) throw new CloudError('other', 'Not an audience at this table');
          if (!/^[0-9a-f]{32}$/.test(r.id)) throw new CloudError('other', 'Not a record id');
          const key = `${r.audience}/${r.id}`;
          const now = rows.get(key)?.version ?? 0;
          if (now !== r.base) {
            refused.push(key);
            continue;
          }
          rows.set(key, { audience: r.audience, id: r.id, sealed: copy(r.sealed), version: now + 1, epoch, tx: this.tx });
          written[key] = now + 1;
        }
        if (Object.keys(written).length) this.tell(id, 'records');
        return { written, refused };
      },
      time: async () => Date.now() + this.skew,
      pushOwn: async (list) => {
        if (list.length > 500) throw new CloudError('other', 'Not a batch of records');
        const rows = this.own.get(user) ?? new Map<string, OwnRow & { tx: number }>();
        this.own.set(user, rows);
        const written: Record<string, number> = {};
        const refused: string[] = [];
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
        if (sealed.length > this.limits.file) throw new CloudError('other', 'The object exceeded the maximum allowed size');
        const files = this.ownFiles.get(user) ?? new Map<string, Bytes>();
        this.ownFiles.set(user, files);
        if (files.has(name)) return 'exists';
        if ([...files.values()].reduce((n, b) => n + b.length, 0) + sealed.length > this.limits.own) return 'full';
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
      ownFiles: async () => [...(this.ownFiles.get(user) ?? [])].map(([name, b]) => ({ name, size: b.length })),
      putFile: async (id, at, sealed) => {
        const s = gmOf(id);
        fileAt(id, at);
        const audienceOk = at.audience === 'table' || (s.members.get(at.audience)?.role === 'player' && s.members.get(at.audience)!.admitted);
        if (!audienceOk) throw new CloudError('denied', 'Not an audience at this table');
        if (sealed.length > this.limits.file) throw new CloudError('other', 'The object exceeded the maximum allowed size');
        const key = `${id}/${at.audience}/${at.name}`;
        if (this.files.has(key)) return 'exists';
        if (this.fileBytes(id) + sealed.length > this.limits.table || this.ownerBytes(s.owner) + sealed.length > this.limits.gm) return 'full';
        this.files.set(key, copy(sealed));
        return 'ok';
      },
      getFile: async (id, at) => {
        const role = roleIn(id);
        fileAt(id, at);
        if (!role || (role !== 'gm' && at.audience !== 'table' && at.audience !== user)) throw new CloudError('denied', 'Not yours to read');
        const b = this.files.get(`${id}/${at.audience}/${at.name}`);
        return b ? copy(b) : null;
      },
      deleteFiles: async (id, list) => {
        gmOf(id);
        for (const at of list) this.files.delete(`${id}/${fileAt(id, at).audience}/${at.name}`);
      },
      files: async (id) => {
        gmOf(id);
        return [...this.files].filter(([k]) => k.startsWith(`${id}/`)).map(([k, b]) => ({ audience: k.split('/')[1]!, name: k.split('/')[2]!, size: b.length }));
      },
      room: async (id) => {
        const s = gmOf(id);
        return { used: this.fileBytes(id), most: this.limits.table, gmUsed: this.ownerBytes(s.owner), gmMost: this.limits.gm };
      },
      pullRecords: async (id, cursor) => {
        const role = roleIn(id);
        if (!role) throw new CloudError('denied', 'You’re not at this table');
        const after = typeof cursor === 'number' ? cursor : 0;
        const rows = [...(this.records.get(id)?.values() ?? [])].filter((r) => r.tx > after && (role === 'gm' || r.audience === 'table' || r.audience === user)).sort((a, b) => a.tx - b.tx);
        return { records: rows.map(({ tx: _tx, ...r }) => ({ ...r, sealed: copy(r.sealed) })), cursor: Math.max(after, ...rows.map((r) => r.tx)) };
      },
      channel: (id) => {
        let me: Listener | null = null;
        const channel: TableChannel = {
          join: (heard, status) => {
            // (Checked as you join, as Realtime does: a newcomer, or somebody not at the table, hears nothing.)
            if (this.down || roleIn(id) === null) return status?.(false);
            me = { user, heard };
            const set = this.listening.get(id) ?? new Set<Listener>();
            set.add(me);
            this.listening.set(id, set);
            status?.(true);
          },
          send: async (event, payload) => {
            if (!me || this.down || this.cut.has(user)) return;
            this.wire.push({ space: id, from: user, event, payload: json(payload) });
            if (this.passing && !this.passing({ space: id, from: user, event, payload: json(payload) })) return;
            this.tell(id, event, user, payload);
          },
          leave: () => {
            if (me) this.listening.get(id)?.delete(me);
            me = null;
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
          this.calls.push(`${user} ${name}`);
          return (value as (...a: unknown[]) => Promise<unknown>)(...args);
        };
      },
    });
  }

  /** Everything a person could ever have been sent: every record they may pull, every live message on their tables' channels, and every file they may read (for "nothing hidden" tests). */
  reachable(user: string): { records: RecordRow[]; live: unknown[]; files: { space: string; audience: string; name: string; sealed: Bytes }[] } {
    const files: { space: string; audience: string; name: string; sealed: Bytes }[] = [];
    for (const [k, sealed] of this.files) {
      const [space, audience, name] = k.split('/') as [string, string, string];
      const m = this.spaces.get(space)?.members.get(user);
      if (m?.admitted && (m.role === 'gm' || audience === 'table' || audience === user)) files.push({ space, audience, name, sealed });
    }
    const records: RecordRow[] = [];
    for (const [space, rows] of this.records) {
      const m = this.spaces.get(space)?.members.get(user);
      if (!m?.admitted) continue;
      for (const r of rows.values()) if (m.role === 'gm' || r.audience === 'table' || r.audience === user) records.push(r);
    }
    return { records, files, live: this.wire.filter((w) => this.spaces.get(w.space)?.members.get(user)?.admitted && w.from !== user).map((w) => w.payload) };
  }
}
