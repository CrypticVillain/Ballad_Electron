/**
 * supabase.ts — the table's server over Supabase's API (the suite's
 * migrations 0038, 0040, 0045 and 0052, `ballad` schema), its files on R2 (main/cloud/storage.ts), and Realtime's private
 * channels `ballad-table:<space>`, `ballad-table:<space>:<person>` and
 * `ballad-table:<space>:gm` (server.ts). No Electron in it. What comes back is checked for
 * its shape: a wrong answer is an error, never something half-read.
 *
 * Patterned on Libretto's main/cloud/supabase.ts (December 2026).
 */
import { projectCalls } from '../../sync/cloud';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { fromBase64, fromBytea, toBase64, toBytea, type Bytes } from '../../../shared/cloud/seal';
import { failure } from '../../cloud/failure';
import { addressesIn, dropFiles, fetchFile, putFile, storageCalls } from '../../cloud/storage';
import { LIVE_EVENTS, RateLimited, ROLL } from './live';
import { CloudError, GM_TOPIC, type FileAt, type FileRoom, type MemberRow, type OwnRow, type RecordRow, type Standing, type TableChannel, type TableRole, type TableServer } from './server';

/** A table's topic on Realtime (server.ts): the table's own, or one person's or the referees' (`to`). */
const topicOf = (space: string, to?: string) => (to ? `ballad-table:${space}:${to}` : `ballad-table:${space}`);
/** A topic this client is subscribed to, and the sides of this computer that listen on it (the table's host and guest share one). */
type Topic = { channel: RealtimeChannel; listeners: Set<Listening>; live: boolean };
type Listening = { as?: string; topic: Topic; heard: (m: { event: string; payload: Record<string, unknown> }) => void; told: () => void };
const subscribed = new WeakMap<SupabaseClient, Map<string, Topic>>();
const shared = (client: SupabaseClient): Map<string, Topic> => {
  let all = subscribed.get(client);
  if (!all) subscribed.set(client, (all = new Map()));
  return all;
};

/**
 * This computer on the server's list of who's connected to a topic, by its sessions there (a Co-GM's computer has two).
 * Not taken (over the rate): asked again a few times; never taken, the others go by what this computer says, as before.
 */
const listed = (topic: Topic, tries = 3): void => {
  const s = [...topic.listeners].flatMap((l) => (l.as ? [l.as] : []));
  if (!s.length) return;
  void topic.channel
    .track({ s })
    .catch(() => 'error')
    .then((said) => {
      if (said === 'ok' || tries <= 1) return;
      setTimeout(() => topic.live && topic.listeners.size && listed(topic, tries - 1), 5000).unref?.();
    });
};

/** Where a file at a table is: "<space>/<table or a player's id>/<name>". */
const pathOf = (space: string, at: FileAt) => `${space}/${at.audience}/${at.name}`;

type Row = Record<string, unknown>;
const wrong = () => new CloudError('other', 'The cloud’s answer wasn’t what it should be.');
const uuid = (v: unknown): string => {
  if (typeof v !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)) throw wrong();
  return v.toLowerCase();
};
const whole = (v: unknown): number => {
  const n = typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw wrong();
  return n;
};
const role = (v: unknown): TableRole => {
  if (v !== 'gm' && v !== 'player') throw wrong();
  return v;
};
const standing = (v: unknown): Standing => (v === null || v === undefined ? null : v === 'waiting' ? 'waiting' : role(v));
const b64 = (v: unknown): Bytes => {
  const bytes = typeof v === 'string' ? fromBase64(v) : null;
  if (!bytes) throw wrong();
  return bytes;
};
const bytea = (v: unknown): Bytes => {
  const bytes = fromBytea(v);
  if (!bytes) throw wrong();
  return bytes;
};
const rows = (v: unknown): Row[] => {
  if (!Array.isArray(v)) throw wrong();
  return v as Row[];
};
const obj = (v: unknown): Row => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw wrong();
  return v as Row;
};

export function supabaseTableServer(client: SupabaseClient, me: string): TableServer {
  const db = client.schema('ballad' as 'public');
  const call = async (name: string, args: Row): Promise<unknown> => {
    const { data, error } = await db.rpc(name as never, args as never);
    if (error) throw failure(error);
    return data;
  };
  const raw = (name: string, args: Row) => db.rpc(name as never, args as never) as unknown as ReturnType<Parameters<typeof putFile>[3]>;
  const select = async (table: string, columns: string, where: (q: ReturnType<ReturnType<typeof db.from>['select']>) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<Row[]> => {
    const { data, error } = await where(db.from(table as never).select(columns));
    if (error) throw failure(error);
    return rows(data);
  };
  return {
    me,
    ...storageCalls(client),
    ...projectCalls(client),
    spaces: async () => {
      const mine = await select('members', 'space_id, role, admitted, cogm', (q) => q.eq('user_id', me));
      if (!mine.length) return [];
      const spaces = await select('spaces', 'id, owner_id, epoch', (q) => q.in('id', mine.map((m) => uuid(m.space_id))));
      return spaces.map((s) => {
        const m = mine.find((x) => x.space_id === s.id)!;
        return { id: uuid(s.id), owner: uuid(s.owner_id), epoch: whole(s.epoch), role: role(m.role), admitted: m.admitted === true, cogm: m.cogm === true };
      });
    },
    createSpace: async (id, key, hello) => ((await call('create_space', { p_id: id, p_key: toBytea(key), p_hello: hello ? toBytea(hello) : null })) === 'ok' ? 'ok' : 'exists'),
    deleteSpace: async (id) => (await call('delete_space', { p_space: id })) === true,
    keys: async (space) => (await select('space_keys', 'epoch, sealed', (q) => q.eq('space_id', space).eq('user_id', me))).map((r) => ({ epoch: whole(r.epoch), sealed: bytea(r.sealed) })),
    members: async (space) => (await select('members', 'user_id, role, admitted, hello, cogm', (q) => q.eq('space_id', space))).map((r): MemberRow => ({ user: uuid(r.user_id), role: role(r.role), admitted: r.admitted === true, hello: r.hello === null || r.hello === undefined ? null : bytea(r.hello), cogm: r.cogm === true })),
    createInvite: async (i) => {
      await call('create_invite', { p_id: i.id, p_space: i.space, p_token_hash: i.hash, p_card: toBytea(i.card), p_days: i.days, p_uses: i.uses });
      return 'ok';
    },
    deleteInvite: async (id) => (await call('delete_invite', { p_id: id })) === true,
    invites: async (space) => (await select('invites', 'id, uses', (q) => q.eq('space_id', space))).map((r) => ({ id: uuid(r.id), uses: whole(r.uses) })),
    peekInvite: async (token) => {
      const r = await call('peek_invite', { p_token: token });
      if (r === null) return null;
      const o = obj(r);
      return { space: uuid(o.space), invite: uuid(o.invite), owner: uuid(o.owner), card: b64(o.card), mine: standing(o.mine) };
    },
    acceptInvite: async (token) => {
      const o = obj(await call('accept_invite', { p_token: token }));
      return { space: uuid(o.space), invite: uuid(o.invite), mine: standing(o.mine) };
    },
    sayHello: async (space, hello) => void (await call('say_hello', { p_space: space, p_hello: toBytea(hello) })),
    admit: async (space, user, epoch, sealed, term) => {
      const answer = await call('admit', { p_space: space, p_user: user, p_epoch: epoch, p_sealed: toBytea(sealed), p_term: term ?? null });
      return answer === 'ok' ? 'ok' : answer === 'referee_changed' ? 'referee_changed' : 'key_changed';
    },
    removeMember: async (space, user) => (await call('remove_member', { p_space: space, p_user: user })) === true,
    setCoGmRemoves: async (space, on) => void (await call('set_cogm_removes', { p_space: space, p_on: on })),
    rotateKey: async (space, from, keys, term) => {
      const answer = await call('rotate_key', { p_space: space, p_from: from, p_keys: keys.map((k) => ({ user: k.user, sealed: toBase64(k.sealed) })), p_term: term ?? null });
      if (answer !== 'ok' && answer !== 'key_changed' && answer !== 'people_changed' && answer !== 'referee_changed') throw wrong();
      return answer;
    },
    putRecords: async (space, epoch, list, term, state, quiet) => {
      const o = obj(await call('put_records', { p_space: space, p_epoch: epoch, p_records: list.map((r) => ({ audience: r.audience, id: r.id, sealed: toBase64(r.sealed), base: r.base })), p_term: term ?? null, p_state: state ? toBytea(state) : null, p_quiet: quiet === true }));
      if (o.referee_changed !== undefined) return { refereeChanged: whole(o.referee_changed) };
      if (o.key_changed !== undefined) return { keyChanged: whole(o.key_changed) };
      const written = obj(o.written);
      return { written: Object.fromEntries(Object.entries(written).map(([k, v]) => [k, whole(v)])), refused: rows(o.refused).map((x) => String(x)) };
    },
    referee: async (space) => {
      const r = (await select('referees', 'computer, term, state, user_id', (q) => q.eq('space_id', space)))[0];
      if (!r) return null;
      if (typeof r.computer !== 'string' || !/^[0-9a-f-]{36}$/.test(r.computer)) throw wrong();
      return { computer: r.computer, term: whole(r.term), state: r.state === null || r.state === undefined ? null : bytea(r.state), user: r.user_id === null || r.user_id === undefined ? null : uuid(r.user_id) };
    },
    takeTable: async (space, computer) => whole(await call('take_table', { p_space: space, p_computer: computer })),
    setCoGm: async (space, user, on) => (await call('set_cogm', { p_space: space, p_user: user, p_on: on })) === true,
    pullRecords: async (space, cursor) => {
      const o = obj(await call('pull_records', { p_space: space, p_cursor: cursor ?? null, p_limit: 500 }));
      const records = rows(o.records).map((r): RecordRow => {
        if (typeof r.id !== 'string' || !/^[0-9a-f]{32}$/.test(r.id) || typeof r.audience !== 'string') throw wrong();
        return { audience: r.audience, id: r.id, sealed: b64(r.sealed), version: whole(r.version), epoch: whole(r.epoch) };
      });
      return { records, cursor: o.cursor ?? cursor ?? null };
    },
    putFile: async (space, at, sealed) => putFile(client, pathOf(space, at), sealed, (size, sha) => raw('add_file', { p_name: pathOf(space, at), p_size: size, p_sha256: sha })),
    getFile: async (space, at) => fetchFile(() => raw('file_link', { p_name: pathOf(space, at) })),
    deleteFiles: async (space, list) => {
      for (let i = 0; i < list.length; i += 100) await dropFiles(client, addressesIn(await call('remove_files', { p_names: list.slice(i, i + 100).map((at) => pathOf(space, at)) })));
    },
    // (0047. A database without it has no such function: then a Co-GM's computer deletes nothing, as before.)
    deletesFiles: async (space) => (await call('deletes_files', { p_space: space }).catch(() => false)) === true,
    files: async (space) =>
      rows(await call('table_files', { p_space: space })).map((r) => {
        if (typeof r.name !== 'string' || !/^[0-9a-f]{32}$/.test(r.name) || typeof r.audience !== 'string') throw wrong();
        return { audience: r.audience, name: r.name, size: whole(r.size) };
      }),
    room: async (space): Promise<FileRoom> => {
      const o = obj(await call('file_room', { p_space: space }));
      return { used: whole(o.used), most: whole(o.most), gmUsed: whole(o.owner_used), gmMost: whole(o.owner_most) };
    },
    pushOwn: async (list) => {
      const o = obj(await call('push_own', { p_records: list.map((r) => ({ id: r.id, sealed: toBase64(r.sealed), base: r.base })) }));
      const written = obj(o.written);
      return { written: Object.fromEntries(Object.entries(written).map(([k, v]) => [k, whole(v)])), refused: rows(o.refused).map((x) => String(x)) };
    },
    pullOwn: async (cursor) => {
      const o = obj(await call('pull_own', { p_cursor: cursor ?? null, p_limit: 500 }));
      const records = rows(o.records).map((r): OwnRow => {
        if (typeof r.id !== 'string' || !/^[0-9a-f]{32}$/.test(r.id)) throw wrong();
        return { id: r.id, sealed: b64(r.sealed), version: whole(r.version) };
      });
      return { records, cursor: o.cursor ?? cursor ?? null };
    },
    putOwnFile: async (name, sealed) => putFile(client, `${me}/own/${name}`, sealed, (size, sha) => raw('add_own_file', { p_name: name, p_size: size, p_sha256: sha })),
    getOwnFile: async (name) => fetchFile(() => raw('own_file_link', { p_name: name })),
    deleteOwnFiles: async (names) => {
      for (let i = 0; i < names.length; i += 100) await dropFiles(client, addressesIn(await call('remove_own_files', { p_files: names.slice(i, i + 100).map((name) => ({ name })), p_now: true })));
    },
    trashOwnFiles: async (list) => {
      // (Addresses come back when the account keeps no trash: deleted at once.)
      for (let i = 0; i < list.length; i += 100) await dropFiles(client, addressesIn(await call('remove_own_files', { p_files: list.slice(i, i + 100).map((f) => ({ name: f.name, note: toBase64(f.note) })), p_now: false })));
    },
    ownFileRestored: async (id) => ((await call('own_file_restored', { p_id: id })) === 'kept' ? 'kept' : 'gone'),
    trashedFile: async (id) => fetchFile(() => raw('trashed_file_link', { p_id: id })),
    ownFiles: async () =>
      rows(await call('own_files', {})).map((r) => {
        if (typeof r.name !== 'string' || !/^[0-9a-f]{32}$/.test(r.name)) throw wrong();
        // (A database without 0052 says no age: new, then, so nothing's tidied by it.)
        return { name: r.name, size: whole(r.size), age: r.age === undefined ? 0 : whole(r.age) };
      }),
    time: async () => {
      const at = await call('server_time', {});
      const ms = typeof at === 'string' ? Date.parse(at) : NaN;
      if (!Number.isFinite(ms)) throw wrong();
      return ms;
    },
    channel: (space, hears = {}) => {
      // The topics this computer listens on: the table's, and (0045) its person's own and the referees'.
      const topics = [topicOf(space), ...(hears.mine ? [topicOf(space, me)] : []), ...(hears.gm ? [topicOf(space, GM_TOPIC)] : [])];
      const all = shared(client);
      const mine = new Map<string, Listening>();
      /** Channels made only to say something on a topic this computer doesn't listen on (said over Realtime's HTTP API). */
      const saying = new Map<string, RealtimeChannel>();
      let live = false;
      /** (Which join this is: one left before it got as far as listening doesn't listen after all.) */
      let joining = 0;
      const out: TableChannel = {
        join(heard, status) {
          const mineNow = ++joining;
          void (async () => {
            await client.realtime.setAuth().catch(() => {});
            if (mineNow !== joining) return;
            const told = () => {
              // (Listening once every topic is; not any more as soon as one isn't: left and joined again, as one.)
              const now = topics.every((t) => mine.get(t)?.topic.live);
              if (now !== live) status?.((live = now));
            };
            for (const name of topics) {
              // (One subscription a topic for this client, however many of the table's sides listen: a Co-GM's
              // computer has two, and Realtime takes one join a topic.)
              let topic = all.get(name);
              if (!topic) {
                const made: Topic = { channel: client.channel(name, { config: { private: true, broadcast: { self: false } } }), listeners: new Set(), live: false };
                topic = made;
                all.set(name, made);
                for (const event of LIVE_EVENTS) made.channel.on('broadcast', { event }, (m: { payload?: unknown }) => made.listeners.forEach((l) => l.heard({ event, payload: (m.payload && typeof m.payload === 'object' ? m.payload : {}) as Record<string, unknown> })));
                // (Who's connected, as the server has it: on the table's own topic only.)
                if (name === topics[0]) made.channel.on('presence', { event: 'sync' }, () => {
                  const s = Object.values(made.channel.presenceState<{ s?: unknown }>()).flatMap((list) => list.flatMap((p) => (Array.isArray(p.s) ? p.s : [])));
                  made.listeners.forEach((l) => l.heard({ event: ROLL, payload: { s } }));
                });
                made.channel.subscribe((s) => {
                  made.live = s === 'SUBSCRIBED';
                  if (made.live) listed(made);
                  made.listeners.forEach((l) => l.told());
                });
              }
              const listening: Listening = { topic, heard, told, ...(name === topics[0] && hears.as ? { as: hears.as } : {}) };
              topic.listeners.add(listening);
              if (topic.live && listening.as) listed(topic);
              mine.set(name, listening);
            }
            told();
          })();
        },
        async send(event, payload, _key, to) {
          const name = topicOf(space, to);
          const joined = all.get(name);
          // (Realtime answers 'ok', or that it didn't take it: over the project's rate, or timed out. Either way the
          // sender (live.ts paced) waits and sends it again, never dropping it.)
          if (joined) {
            if (!to && !mine.has(name)) return;
            const said = await joined.channel.send({ type: 'broadcast', event, payload });
            if (said !== 'ok') throw new RateLimited(String(said));
            return;
          }
          // (The table's own topic is only spoken on once it's joined, as before.)
          if (!to || !mine.size) return;
          // A topic this computer may speak on but not hear (a player to the referees, the table's computer to one
          // person): Realtime lets nobody join a topic they can't hear, so it's said over its HTTP API, which checks
          // 0045's rule for speaking with this account's token.
          let channel = saying.get(name);
          if (!channel) saying.set(name, (channel = client.channel(name, { config: { private: true } })));
          try {
            await channel.httpSend(event, payload);
          } catch (e) {
            const why = String((e as Error)?.message ?? e);
            // (Over the rate, or no answer: again later. Refused for good, as for somebody taken off the table: as if
            // it were lost on the way, which the table makes up for.)
            if (/v2\.97|404/.test(why)) {
              // (A Realtime server from before that call: its older one, which an unjoined channel's send() uses.)
              const said = await channel.send({ type: 'broadcast', event, payload });
              if (said !== 'ok') throw new RateLimited(String(said));
              return;
            }
            if (!/permission|unauthori[sz]ed|forbidden|not allowed|payload/i.test(why)) throw new RateLimited(why);
          }
        },
        leave() {
          joining++;
          for (const [name, l] of mine) {
            l.topic.listeners.delete(l);
            if (l.topic.listeners.size || all.get(name) !== l.topic) {
              if (l.as && l.topic.live) listed(l.topic);
              continue;
            }
            all.delete(name);
            void client.removeChannel(l.topic.channel);
          }
          mine.clear();
          // (A channel made only to speak: removed, unless a side of this computer listens on that topic by now.)
          for (const [name, channel] of saying) if (all.get(name)?.channel !== channel) void client.removeChannel(channel);
          saying.clear();
          live = false;
        },
      };
      return out;
    },
  };
}
