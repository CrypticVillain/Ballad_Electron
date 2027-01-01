/**
 * cloud.ts — projects in the cloud, over Supabase's API (the suite's migration 0061, `ballad` schema), their files on R2
 * (main/cloud/storage.ts). No Electron in it. What comes back is checked for its shape: a wrong answer is an error.
 *
 * A record bigger than a row may be (ROW_MOST) goes as a file, named by a hash of its sealed bytes, and the row says
 * which: the database's room is the scarce one. Nobody above this has to know.
 */
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fromBase64, toBase64, toBytea, type Bytes } from '../../shared/cloud/seal';
import { CloudError, failure } from '../cloud/failure';
import { addressesIn, dropFiles, fetchFile, putFile } from '../cloud/storage';
import { FULL, type ProjectCloud, type ProjectFileRow, type ProjectRoom, type ProjectRow, type SealedPut, type SealedRow } from './server';

type Row = Record<string, unknown>;
type Raw = Parameters<typeof putFile>[3] extends (...a: never[]) => infer R ? R : never;

/** What one row may hold (0061 project_records.sealed), and about how much one call sends. */
export const ROW_MOST = 32 * 1024;
const CALL_MOST = 1.5 * 1024 * 1024;
/** How often a page is asked for again when one of its files was replaced as it was fetched. */
const TRIES = 3;

const wrong = () => new CloudError('other', 'The cloud’s answer wasn’t what it should be.');
const obj = (v: unknown): Row => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw wrong();
  return v as Row;
};
const rows = (v: unknown): Row[] => {
  if (!Array.isArray(v)) throw wrong();
  return v.map(obj);
};
const match = (v: unknown, as: RegExp): string => {
  if (typeof v !== 'string' || !as.test(v)) throw wrong();
  return v;
};
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const HEX = /^[0-9a-f]{32}$/;
const whole = (v: unknown): number => {
  const n = typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw wrong();
  return n;
};
const b64 = (v: unknown): Bytes => {
  const bytes = typeof v === 'string' ? fromBase64(v) : null;
  if (!bytes) throw wrong();
  return bytes;
};
const own = (b: Uint8Array): Bytes => new Uint8Array(b);

/** Work done a few at a time, in order of `list`. */
async function few<T, R>(list: T[], work: (x: T) => Promise<R>, most = 4): Promise<R[]> {
  const out = new Array<R>(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(most, list.length) }, async () => {
    for (let i = next++; i < list.length; i = next++) out[i] = await work(list[i]!);
  }));
  return out;
}

export function projectCalls(client: SupabaseClient): ProjectCloud {
  const db = client.schema('ballad' as 'public');
  const raw = (name: string, args: Row) => db.rpc(name as never, args as never) as unknown as Raw;
  const call = async (name: string, args: Row = {}): Promise<unknown> => {
    const { data, error } = await raw(name, args);
    if (error) throw error.hint === 'full' ? new CloudError('other', FULL) : failure(error);
    return data;
  };
  const put = (id: string, name: string, sealed: Bytes) => putFile(client, `project/${id}/${name}`, sealed, (size, sha) => raw('add_project_file', { p_project: id, p_name: name, p_size: size, p_sha256: sha }));
  const get = (id: string, name: string, url?: string) => {
    let given = url;
    return fetchFile(async () => {
      if (given === undefined) return raw('project_file_link', { p_project: id, p_name: name });
      const data = given;
      given = undefined;
      return { data, error: null };
    });
  };

  return {
    projects: async () =>
      rows(await call('my_projects')).map((r): ProjectRow => ({
        id: match(r.id, UUID),
        name: match(r.name, HEX),
        epoch: whole(r.epoch),
        seq: whole(r.seq),
        ended: r.ended === true,
        card: r.card === null || r.card === undefined ? null : b64(r.card),
        keys: rows(r.keys).map((k) => ({ epoch: whole(k.epoch), sealed: b64(k.sealed) })),
      })),
    createProject: async (name, key, card) => {
      const o = obj(await call('create_project', { p_name: name, p_key: toBytea(key), p_card: toBytea(card) }));
      return { id: match(o.id, UUID), made: o.made === true };
    },
    setProjectCard: async (id, card) => void (await call('set_project_card', { p_project: id, p_card: card && toBytea(card) })),
    deleteProject: async (id) => {
      const addresses = await call('delete_project', { p_project: id });
      if (addresses !== null) await dropFiles(client, addressesIn(addresses));
    },
    projectRooms: async () => {
      const o = obj(await call('project_rooms'));
      const room = (v: unknown): ProjectRoom => ({ records: whole(obj(v).records), bytes: whole(obj(v).bytes), files: whole(obj(v).files), fileBytes: whole(obj(v).file_bytes) });
      return { most: whole(o.most), projects: Object.fromEntries(Object.entries(obj(o.projects)).map(([id, v]) => [id, room(v)])) };
    },

    pullProject: async (id, after) => {
      for (let tries = 1; ; tries++) {
        const page = rows(await call('pull_project', { p_project: id, p_after: after })).map((r) => ({ id: match(r.id, HEX), version: whole(r.version), sealed: r.sealed === undefined ? null : b64(r.sealed), file: r.file === undefined ? null : match(r.file, HEX), url: typeof r.url === 'string' ? r.url : undefined }));
        const sealed = await few(page, async (r) => r.sealed ?? (r.file ? get(id, `r/${r.file}`, r.url) : null));
        // (One isn't there any more: its record was written again just now, and has another. Asked for again.)
        if (sealed.every((s) => s !== null)) return { rows: page.map((r, i): SealedRow => ({ id: r.id, version: r.version, sealed: sealed[i]! })), cursor: page.at(-1)?.version ?? after };
        if (tries >= TRIES) throw new CloudError('other', 'Part of the project couldn’t be fetched.');
      }
    },
    pushProject: async (id, epoch, puts) => {
      const out = { written: {} as Record<string, number>, refused: [] as string[] };
      const big = puts.filter((p) => p.sealed.length > ROW_MOST);
      const files = new Map<SealedPut, string>();
      await few(big, async (p) => {
        const name = createHash('sha256').update(p.sealed).digest('hex').slice(0, 32);
        if ((await put(id, `r/${name}`, own(p.sealed))) === 'full') throw new CloudError('other', FULL);
        files.set(p, name);
      }, 2);
      let batch: Row[] = [];
      let size = 0;
      const send = async () => {
        if (!batch.length) return;
        const o = obj(await call('push_project', { p_project: id, p_epoch: epoch, p_records: batch }));
        if (o.key_changed !== undefined) throw new CloudError('other', 'The project has a new key.');
        for (const [k, v] of Object.entries(obj(o.written))) out.written[k] = whole(v);
        if (!Array.isArray(o.refused)) throw wrong();
        out.refused.push(...o.refused.map((x) => match(x, HEX)));
        batch = [];
        size = 0;
      };
      for (const p of puts) {
        const file = files.get(p);
        if (!file && size + p.sealed.length > CALL_MOST) await send();
        batch.push({ id: p.id, base: p.base, ...(file ? { file } : { sealed: toBase64(p.sealed) }) });
        if (!file) size += p.sealed.length;
      }
      await send();
      return out;
    },

    putProjectFile: (id, name, sealed) => put(id, `f/${name}`, sealed),
    getProjectFile: (id, name) => get(id, `f/${name}`),
    projectFiles: async (id) => rows(await call('project_files', { p_project: id })).map((r): ProjectFileRow => ({ name: match(r.name, HEX), size: whole(r.size), age: whole(r.age) })),
    trashProjectFiles: async (id, files) => {
      // (Addresses come back when the account keeps no trash: deleted at once.)
      for (let i = 0; i < files.length; i += 100) await dropFiles(client, addressesIn(await call('remove_project_files', { p_project: id, p_files: files.slice(i, i + 100).map((f) => ({ name: f.name, note: toBase64(f.note) })), p_now: false })));
    },
    deleteProjectFiles: async (id, names) => {
      for (let i = 0; i < names.length; i += 100) await dropFiles(client, addressesIn(await call('remove_project_files', { p_project: id, p_files: names.slice(i, i + 100).map((name) => ({ name })), p_now: true })));
    },
    tidyProject: async (id) => dropFiles(client, addressesIn(await call('tidy_project', { p_project: id }))),
  };
}
