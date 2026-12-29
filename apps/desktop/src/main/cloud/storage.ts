/**
 * storage.ts — files in the cloud: Cloudflare R2, through the suite's Worker
 * (docs/cloudflare-files.md). The database decides who may do what, and says
 * so in an address, good for a few minutes, for one file and one thing to do
 * with it; the Worker does what the address says, and answers an upload or a
 * delete with a receipt, which the database is shown. No Electron in it.
 *
 *   putFile       up: an address (the caller's own function gives it), the bytes, the receipt
 *   fetchFile     down
 *   dropFiles     deletes. One that can't be made now is the suite's hourly cleanup's.
 *   storageCalls  the account's storage: what it takes, the trash, how long that's kept
 *
 * Every Monospace app does this the same way; only the functions that check
 * its own rules (`ballad.add_file` and so on) are Ballad's.
 */
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fromBase64, type Bytes } from '../../shared/cloud/seal';
import type { Amount, StorageUse } from '../../shared/cloud/storage';
import { CloudError, failure } from './failure';

/** A file in the trash as the server has it; `note` is the app's own, sealed. */
export type Trashed = { id: string; app: string; size: number; title: string | null; note: Bytes | null; deleted: number; goes: number; restoring: boolean };
/** A file to put back, asked for from here or the website: this computer has it for ten minutes. */
export type ToRestore = { id: string; name: string; size: number; note: Bytes | null };

export interface StorageServer {
  storage(): Promise<StorageUse>;
  /** The trash, newest first (every app's). */
  trash(): Promise<Trashed[]>;
  /** What would go at once if deleted files were kept `days` (null: as the account's) for `app` (null: the apps without a time of their own). */
  keepPreview(days: number | null, app: string | null): Promise<Amount>;
  setKeep(days: number | null, app: string | null): Promise<void>;
  /** Files of the trash gone for good: one app's (null: every app's), or only `ids`. Those waiting to be restored stay. */
  emptyTrash(app: string | null, ids: string[] | null): Promise<Amount>;
  /** Asks for files to be put back: their own app does it, on whichever computer it's open. */
  askRestore(ids: string[]): Promise<void>;
  cancelRestore(ids: string[]): Promise<void>;
  /** Ballad's files waiting to be put back, for this computer (`device`) to. */
  takeRestores(device: string): Promise<ToRestore[]>;
  /** Ones it took and has nowhere to put: they wait for a computer that has, or to be canceled. */
  leaveRestores(ids: string[], device: string): Promise<void>;
}

type Row = Record<string, unknown>;
const wrong = () => new CloudError('other', 'The cloud’s answer wasn’t what it should be.');
const obj = (v: unknown): Row => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw wrong();
  return v as Row;
};
const rows = (v: unknown): Row[] => {
  if (!Array.isArray(v)) throw wrong();
  return v.map(obj);
};
const texts = (v: unknown): string[] => {
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw wrong();
  return v as string[];
};
const text = (v: unknown): string => {
  if (typeof v !== 'string' || !v) throw wrong();
  return v;
};
const whole = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw wrong();
  return v;
};
const time = (v: unknown): number => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  if (!Number.isFinite(t)) throw wrong();
  return t;
};
const amount = (v: unknown): Amount => ({ files: whole(obj(v).files), bytes: whole(obj(v).bytes) });
const note = (v: unknown): Bytes | null => (typeof v === 'string' ? fromBase64(v) : null);

/** A file of 50 MB on a slow line: this long, then it's given up (and tried again later). */
const FILE_TAKES = 30 * 60_000;
export type Fetch = typeof fetch;

async function reach(fetcher: Fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(FILE_TAKES) });
  } catch (e) {
    throw new CloudError('offline', `The file store couldn’t be reached: ${String((e as Error)?.message ?? e)}`);
  }
}

/** What the Worker's refusal means. (Never its address in a message: that's a key to the file.) */
async function refused(res: Response): Promise<CloudError> {
  const why = await res.json().then((x) => String((x as { error?: unknown }).error ?? ''), () => '');
  return new CloudError(res.status >= 500 || res.status === 429 ? 'offline' : 'other', `The file store refused: ${res.status} ${why}`.trim());
}

type Rpc = (name: string, args: Row) => PromiseLike<{ data: unknown; error: { message: string; code?: string; hint?: string } | null }>;

/** Shows the database what the Worker did: what it makes of each receipt ('kept', 'gone', 'refused'). */
async function done(client: SupabaseClient, receipts: string[]): Promise<string[]> {
  if (!receipts.length) return [];
  const { data, error } = await client.rpc('files_done', { p_receipts: receipts });
  if (error) throw failure(error);
  return texts(data);
}

/**
 * Uploads that didn't go through, by name (the last two): sealing the same file again makes other bytes, and other
 * bytes would be a second upload, taking the room of both until the first is given up. A name says what's in the file
 * (it's made from a hash of it), so what was sealed before is as good.
 */
const again = new Map<string, Bytes>();
const remember = (name: string, bytes: Bytes) => {
  again.delete(name);
  again.set(name, bytes);
  while (again.size > 2) again.delete(again.keys().next().value as string);
};

/**
 * Puts a file up. `grant`: the app's own function, which answers with an address, or says it's there already.
 * 'full': no room for it, or it's too big.
 */
export async function putFile(client: SupabaseClient, name: string, sealed: Bytes, grant: (size: number, sha256: string) => ReturnType<Rpc>, fetcher: Fetch = fetch): Promise<'ok' | 'exists' | 'full'> {
  const bytes = again.get(name) ?? sealed;
  remember(name, bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  for (let tries = 0; ; tries++) {
    const { data, error } = await grant(bytes.length, sha256);
    if (error) {
      if (error.code === '54000') {
        again.delete(name);
        return 'full';
      }
      throw failure(error);
    }
    const said = obj(data);
    if (said.exists === true) {
      again.delete(name);
      return 'exists';
    }
    const res = await reach(fetcher, text(said.url), { method: 'PUT', body: bytes, headers: { 'content-type': 'application/octet-stream' } });
    if (!res.ok) {
      const e = await refused(res);
      // (The address ran out on the way: a new one, once.)
      if (res.status === 403 && tries === 0) continue;
      throw e;
    }
    const [answer] = await done(client, [text(obj(await res.json().catch(() => null)).receipt)]);
    if (answer === 'kept') {
      again.delete(name);
      return 'ok';
    }
    // (It was given up meanwhile: up once more.)
    if (answer !== 'gone' || tries > 0) throw new CloudError('other', 'The upload wasn’t taken.');
  }
}

/** Fetches a file from an address (null: there's none, so it isn't there). */
export async function fetchFile(link: () => ReturnType<Rpc>, fetcher: Fetch = fetch): Promise<Bytes | null> {
  for (let tries = 0; ; tries++) {
    const { data, error } = await link();
    if (error) throw failure(error);
    if (data === null || data === undefined) return null;
    const res = await reach(fetcher, text(data), { method: 'GET' });
    if (res.ok) {
      try {
        return new Uint8Array(await res.arrayBuffer());
      } catch (e) {
        throw new CloudError('offline', `The file didn’t come through: ${String((e as Error)?.message ?? e)}`);
      }
    }
    const e = await refused(res);
    if (res.status === 404) return null;
    if (res.status !== 403 || tries > 0) throw e;
  }
}

/** Sends deletes to the addresses the database gave. What doesn't go through now, the hourly cleanup does: the files are out of reach already. */
export async function dropFiles(client: SupabaseClient, addresses: string[], fetcher: Fetch = fetch): Promise<void> {
  const left = [...addresses];
  const receipts: string[] = [];
  const work = async () => {
    for (let url = left.shift(); url; url = left.shift()) {
      const res = await reach(fetcher, url, { method: 'DELETE' }).catch(() => null);
      const said = res?.ok ? ((await res.json().catch(() => null)) as { receipt?: unknown } | null) : null;
      if (typeof said?.receipt === 'string') receipts.push(said.receipt);
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  await done(client, receipts).catch(() => {});
}
/** (For a function's answer: the addresses in it.) */
export const addressesIn = texts;

/** The account's storage, over the suite's shared functions. */
export function storageCalls(client: SupabaseClient, fetcher: Fetch = fetch): StorageServer {
  const call = async (name: string, args: Row = {}): Promise<unknown> => {
    const { data, error } = await client.rpc(name, args);
    if (error) throw failure(error);
    return data;
  };
  return {
    storage: async () => {
      const s = obj(await call('files_storage'));
      const plan = obj(s.plan);
      return {
        plan: { name: text(plan.name), bytes: whole(plan.bytes) },
        used: whole(s.used),
        files: whole(s.files),
        keepDays: whole(s.keep_days),
        apps: rows(s.apps).map((a) => ({
          app: text(a.app),
          moved: a.moved === true,
          bytes: whole(a.bytes),
          files: whole(a.files),
          trashBytes: whole(a.trash_bytes),
          trashFiles: whole(a.trash_files),
          movingBytes: whole(a.moving_bytes),
          addedBytes: whole(a.added_bytes),
          addedFiles: whole(a.added_files),
          keepDays: a.keep_days === null || a.keep_days === undefined ? null : whole(a.keep_days),
          oldBytes: whole(a.old_bytes),
        })),
      };
    },
    trash: async () => {
      const out: Trashed[] = [];
      for (let after: Row = {}, page = 0; page < 10; page++) {
        const list = rows(await call('files_trash', { p_app: null, p_limit: 500, ...after }));
        for (const t of list) out.push({ id: text(t.id), app: text(t.app), size: whole(t.size), title: typeof t.title === 'string' ? t.title : null, note: note(t.note), deleted: time(t.deleted), goes: time(t.goes), restoring: t.restoring === true });
        if (list.length < 500) break;
        after = { p_before: list[list.length - 1]!.deleted, p_before_id: list[list.length - 1]!.id };
      }
      return out;
    },
    keepPreview: async (days, app) => amount(await call('files_keep_preview', { p_days: days, p_app: app })),
    setKeep: async (days, app) => {
      await call('files_set_keep', { p_days: days, p_app: app });
      await clear();
    },
    emptyTrash: async (app, ids) => {
      const gone = { files: 0, bytes: 0 };
      // (Ids a few hundred at a time; none: all of it.)
      for (let i = 0; i === 0 || (ids && i < ids.length); i += 200) {
        const a = amount(await call('files_empty_trash', { p_app: app, p_ids: ids && ids.slice(i, i + 200) }));
        gone.files += a.files;
        gone.bytes += a.bytes;
      }
      await clear();
      return gone;
    },
    askRestore: async (ids) => {
      for (let i = 0; i < ids.length; i += 200) await call('files_ask_restore', { p_ids: ids.slice(i, i + 200) });
    },
    cancelRestore: async (ids) => {
      for (let i = 0; i < ids.length; i += 200) await call('files_cancel_restore', { p_ids: ids.slice(i, i + 200) });
    },
    takeRestores: async (device) => rows(await call('files_take_restores', { p_app: 'ballad', p_device: device, p_limit: 100 })).map((r) => ({ id: text(r.id), name: text(r.name), size: whole(r.size), note: note(r.note) })),
    leaveRestores: async (ids, device) => void (await call('files_leave_restores', { p_ids: ids, p_device: device })),
  };

  /** What's been let go of, deleted now rather than by the hourly cleanup, so its room is free at once. */
  async function clear() {
    for (let i = 0; i < 20; i++) {
      const addresses = await call('files_to_delete', { p_limit: 100 }).then(texts).catch(() => []);
      if (!addresses.length) return;
      await dropFiles(client, addresses, fetcher);
    }
  }
}
