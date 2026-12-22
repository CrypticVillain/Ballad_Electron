/**
 * supabase.ts — the table's server over Supabase's API (the suite's
 * migration 0038, `ballad` schema) and Realtime's private channel
 * `ballad-table:<space>`. No Electron in it. What comes back is checked for
 * its shape: a wrong answer is an error, never something half-read.
 *
 * Patterned on Libretto's main/cloud/supabase.ts (December 2026).
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { fromBase64, fromBytea, toBase64, toBytea, type Bytes } from '../../../shared/cloud/seal';
import { failure } from '../../cloud/failure';
import { LIVE_EVENTS } from './live';
import { CloudError, type MemberRow, type RecordRow, type Standing, type TableChannel, type TableRole, type TableServer } from './server';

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
  const select = async (table: string, columns: string, where: (q: ReturnType<ReturnType<typeof db.from>['select']>) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<Row[]> => {
    const { data, error } = await where(db.from(table as never).select(columns));
    if (error) throw failure(error);
    return rows(data);
  };
  return {
    me,
    spaces: async () => {
      const mine = await select('members', 'space_id, role, admitted', (q) => q.eq('user_id', me));
      if (!mine.length) return [];
      const spaces = await select('spaces', 'id, owner_id, epoch', (q) => q.in('id', mine.map((m) => uuid(m.space_id))));
      return spaces.map((s) => {
        const m = mine.find((x) => x.space_id === s.id)!;
        return { id: uuid(s.id), owner: uuid(s.owner_id), epoch: whole(s.epoch), role: role(m.role), admitted: m.admitted === true };
      });
    },
    createSpace: async (id, key, hello) => ((await call('create_space', { p_id: id, p_key: toBytea(key), p_hello: hello ? toBytea(hello) : null })) === 'ok' ? 'ok' : 'exists'),
    deleteSpace: async (id) => (await call('delete_space', { p_space: id })) === true,
    keys: async (space) => (await select('space_keys', 'epoch, sealed', (q) => q.eq('space_id', space).eq('user_id', me))).map((r) => ({ epoch: whole(r.epoch), sealed: bytea(r.sealed) })),
    members: async (space) => (await select('members', 'user_id, role, admitted, hello', (q) => q.eq('space_id', space))).map((r): MemberRow => ({ user: uuid(r.user_id), role: role(r.role), admitted: r.admitted === true, hello: r.hello === null || r.hello === undefined ? null : bytea(r.hello) })),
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
    admit: async (space, user, epoch, sealed) => ((await call('admit', { p_space: space, p_user: user, p_epoch: epoch, p_sealed: toBytea(sealed) })) === 'ok' ? 'ok' : 'key_changed'),
    removeMember: async (space, user) => (await call('remove_member', { p_space: space, p_user: user })) === true,
    rotateKey: async (space, from, keys) => {
      const answer = await call('rotate_key', { p_space: space, p_from: from, p_keys: keys.map((k) => ({ user: k.user, sealed: toBase64(k.sealed) })) });
      if (answer !== 'ok' && answer !== 'key_changed' && answer !== 'people_changed') throw wrong();
      return answer;
    },
    putRecords: async (space, epoch, list) => {
      const o = obj(await call('put_records', { p_space: space, p_epoch: epoch, p_records: list.map((r) => ({ audience: r.audience, id: r.id, sealed: toBase64(r.sealed), base: r.base })) }));
      if (o.key_changed !== undefined) return { keyChanged: whole(o.key_changed) };
      const written = obj(o.written);
      return { written: Object.fromEntries(Object.entries(written).map(([k, v]) => [k, whole(v)])), refused: rows(o.refused).map((x) => String(x)) };
    },
    pullRecords: async (space, cursor) => {
      const o = obj(await call('pull_records', { p_space: space, p_cursor: cursor ?? null, p_limit: 500 }));
      const records = rows(o.records).map((r): RecordRow => {
        if (typeof r.id !== 'string' || !/^[0-9a-f]{32}$/.test(r.id) || typeof r.audience !== 'string') throw wrong();
        return { audience: r.audience, id: r.id, sealed: b64(r.sealed), version: whole(r.version), epoch: whole(r.epoch) };
      });
      return { records, cursor: o.cursor ?? cursor ?? null };
    },
    time: async () => {
      const at = await call('server_time', {});
      const ms = typeof at === 'string' ? Date.parse(at) : NaN;
      if (!Number.isFinite(ms)) throw wrong();
      return ms;
    },
    channel: (space) => {
      let channel: RealtimeChannel | null = null;
      const out: TableChannel = {
        join(heard, status) {
          void (async () => {
            await client.realtime.setAuth().catch(() => {});
            channel = client.channel(`ballad-table:${space}`, { config: { private: true, broadcast: { self: false } } });
            for (const event of LIVE_EVENTS) channel.on('broadcast', { event }, (m: { payload?: unknown }) => heard({ event, payload: (m.payload && typeof m.payload === 'object' ? m.payload : {}) as Record<string, unknown> }));
            channel.subscribe((s) => status?.(s === 'SUBSCRIBED'));
          })();
        },
        async send(event, payload) {
          await channel?.send({ type: 'broadcast', event, payload });
        },
        leave() {
          if (channel) void client.removeChannel(channel);
          channel = null;
        },
      };
      return out;
    },
  };
}
