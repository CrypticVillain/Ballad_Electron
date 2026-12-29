/**
 * Files to and from Cloudflare R2 (storage.ts), with a stand-in for the
 * suite's database and Worker: an address asked for, the bytes sent, the
 * receipt shown; and what happens when any of it doesn't go through. The real
 * ones are tested by the suite's supabase/tests and workers/files/test.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CloudError } from './failure';
import { dropFiles, fetchFile, putFile, storageCalls, type Fetch } from './storage';

const bytes = (...n: number[]) => new Uint8Array(n);
const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** A database that gives addresses, and a Worker that keeps what's sent to them. */
function store() {
  const s = {
    kept: new Map<string, Uint8Array>(),
    granted: [] as { size: number; sha256: string }[],
    receipts: [] as string[],
    /** What the next requests come to, instead: a status, or 'down'. */
    next: [] as (number | 'down')[],
    says: ['kept'] as string[],
    rpcs: [] as [string, unknown][],
    answers: {} as Record<string, unknown>,
  };
  const grant = async (size: number, sha256: string) => {
    s.granted.push({ size, sha256 });
    return { data: { url: `https://files.test/ballad/${s.granted.length}?t=secret` }, error: null };
  };
  const fetcher = (async (url: string, init: RequestInit) => {
    const next = s.next.shift();
    if (next === 'down') throw new TypeError('fetch failed');
    if (next) return new Response('{"error":"no"}', { status: next });
    const key = new URL(url).pathname;
    if (init.method === 'PUT') s.kept.set(key, init.body as Uint8Array);
    if (init.method === 'GET') return s.kept.has(key) ? new Response(new Uint8Array(s.kept.get(key)!)) : new Response('{"error":"missing"}', { status: 404 });
    if (init.method === 'DELETE') s.kept.delete(key);
    return Response.json({ receipt: `${init.method} ${key}` });
  }) as Fetch;
  const client = {
    rpc: async (name: string, args: { p_receipts?: string[] }) => {
      s.rpcs.push([name, args]);
      if (name !== 'files_done') return { data: s.answers[name] ?? null, error: null };
      s.receipts.push(...args.p_receipts!);
      return { data: args.p_receipts!.map((_, i) => s.says[i] ?? 'kept'), error: null };
    },
  } as unknown as SupabaseClient;
  return { s, grant, fetcher, client };
}

test('up: the address is asked for the bytes’ size and hash, and the receipt is shown', async () => {
  const { s, grant, fetcher, client } = store();
  const b = bytes(1, 2, 3);
  assert.equal(await putFile(client, 'a', b, grant, fetcher), 'ok');
  assert.deepEqual(s.granted, [{ size: 3, sha256: hash(b) }]);
  assert.deepEqual(s.receipts, ['PUT /ballad/1']);
  assert.deepEqual(s.kept.get('/ballad/1'), b);
});

test('up: there already, and no room', async () => {
  const { s, fetcher, client } = store();
  assert.equal(await putFile(client, 'b', bytes(1), async () => ({ data: { exists: true }, error: null }), fetcher), 'exists');
  assert.equal(await putFile(client, 'b', bytes(1), async () => ({ data: null, error: { code: '54000', hint: 'full', message: 'no room' } }), fetcher), 'full');
  await assert.rejects(putFile(client, 'b', bytes(1), async () => ({ data: null, error: { code: '42501', message: 'not yours' } }), fetcher), (e: CloudError) => e.why === 'denied');
  assert.equal(s.kept.size, 0);
});

test('up: what didn’t go through is sent again as it was, so it takes no more room; and no error says the address', async () => {
  const { s, grant, fetcher, client } = store();
  s.next = ['down'];
  await assert.rejects(putFile(client, 'c', bytes(1, 1), grant, fetcher), (e: CloudError) => e.why === 'offline' && !e.message.includes('secret'));
  s.next = [502];
  await assert.rejects(putFile(client, 'c', bytes(2, 2), grant, fetcher), (e: CloudError) => e.why === 'offline' && !e.message.includes('secret'));
  assert.equal(await putFile(client, 'c', bytes(3, 3), grant, fetcher), 'ok');
  assert.deepEqual(new Set(s.granted.map((g) => g.sha256)), new Set([hash(bytes(1, 1))]));
  // Done with: the next of that name is what it is.
  assert.equal(await putFile(client, 'c', bytes(4, 4), grant, fetcher), 'ok');
  assert.equal(s.granted.at(-1)!.sha256, hash(bytes(4, 4)));
});

test('up: an address that ran out is asked for again, once; an upload given up meanwhile goes up again, once', async () => {
  const { s, grant, fetcher, client } = store();
  s.next = [403];
  assert.equal(await putFile(client, 'd', bytes(1), grant, fetcher), 'ok');
  assert.equal(s.granted.length, 2);
  s.next = [403, 403];
  await assert.rejects(putFile(client, 'e', bytes(1), grant, fetcher), CloudError);
  s.says = ['gone'];
  await assert.rejects(putFile(client, 'f', bytes(1), grant, fetcher), CloudError);
  assert.equal(s.granted.length, 6);
});

test('down: the bytes, or nothing', async () => {
  const { s, fetcher } = store();
  s.kept.set('/ballad/x', bytes(7));
  const link = (url: string | null) => async () => ({ data: url, error: null });
  assert.deepEqual(await fetchFile(link('https://files.test/ballad/x?t=secret'), fetcher), bytes(7));
  assert.equal(await fetchFile(link(null), fetcher), null);
  assert.equal(await fetchFile(link('https://files.test/ballad/y?t=secret'), fetcher), null);
  s.next = ['down'];
  await assert.rejects(fetchFile(link('https://files.test/ballad/x?t=secret'), fetcher), (e: CloudError) => e.why === 'offline');
});

test('deletes: all of them, with their receipts; one that doesn’t go through is left to the cleanup', async () => {
  const { s, fetcher, client } = store();
  for (let i = 0; i < 9; i++) s.kept.set(`/ballad/${i}`, bytes(i));
  s.next = [502];
  await dropFiles(client, [...s.kept.keys()].map((k) => `https://files.test${k}?t=secret`), fetcher);
  assert.equal(s.kept.size, 1);
  assert.equal(s.receipts.length, 8);
  await dropFiles(client, [], fetcher);
  assert.equal(s.rpcs.length, 1, 'nothing to show, nothing asked');
});

test('the storage page’s numbers are read as they are, and emptying the trash deletes at once', async () => {
  const { s, fetcher, client } = store();
  s.answers.files_storage = {
    plan: { plan: 'testing', name: 'Testing', bytes: 100, files: 9 }, used: 30, files: 2, keep_days: 7,
    apps: [{ app: 'ballad', moved: true, bytes: 20, files: 1, trash_bytes: 10, trash_files: 1, moving_bytes: 0, added_bytes: 5, added_files: 1, keep_days: null, old_bytes: 0 }],
  };
  s.answers.files_empty_trash = { files: 1, bytes: 10 };
  s.answers.files_to_delete = ['https://files.test/ballad/z?t=secret'];
  const calls = storageCalls(client, fetcher);
  const use = await calls.storage();
  assert.deepEqual([use.plan, use.used, use.keepDays], [{ name: 'Testing', bytes: 100 }, 30, 7]);
  assert.deepEqual(use.apps[0], { app: 'ballad', moved: true, bytes: 20, files: 1, trashBytes: 10, trashFiles: 1, movingBytes: 0, addedBytes: 5, addedFiles: 1, keepDays: null, oldBytes: 0 });
  const once = s.answers.files_to_delete;
  s.rpcs.length = 0;
  // (The second time it's asked, there's nothing left.)
  Object.defineProperty(s.answers, 'files_to_delete', { get: () => (s.rpcs.filter(([n]) => n === 'files_to_delete').length > 1 ? [] : once) });
  assert.deepEqual(await calls.emptyTrash('ballad', null), { files: 1, bytes: 10 });
  assert.deepEqual(s.receipts, ['DELETE /ballad/z']);
  s.answers.files_storage = { used: 'lots' };
  await assert.rejects(calls.storage(), CloudError);
});
