/** What's asked of Supabase for projects (cloud.ts): big records as files, answers checked, a full cloud told apart. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { toBase64 } from '../../shared/cloud/seal';
import { CloudError } from '../cloud/failure';
import { projectCalls, ROW_MOST } from './cloud';
import { isFull } from './server';

const P = '11111111-1111-4111-8111-111111111111';
const hex = (c: string) => c.repeat(32);
const sealed = (size: number, fill = 7) => new Uint8Array(size).fill(fill);

/** A database that answers as the test says, and a file store in memory. */
function stub(answers: Record<string, (args: Record<string, unknown>) => unknown>) {
  const asked: { name: string; args: Record<string, unknown> }[] = [];
  const stored = new Map<string, Uint8Array>();
  const rpc = (name: string, args: Record<string, unknown> = {}) => {
    asked.push({ name, args });
    try {
      return Promise.resolve({ data: answers[name]?.(args) ?? null, error: null });
    } catch (e) {
      return Promise.resolve({ data: null, error: e });
    }
  };
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const at = String(url);
    if (init?.method === 'PUT') {
      stored.set(at, new Uint8Array(init.body as Uint8Array));
      return Response.json({ receipt: 'r' });
    }
    const b = stored.get(at);
    return b ? new Response(new Uint8Array(b)) : Response.json({ error: 'gone' }, { status: 404 });
  }) as typeof fetch;
  const client = { rpc: (name: string, args: Record<string, unknown>) => (name === 'files_done' ? Promise.resolve({ data: ['kept'], error: null }) : rpc(name, args)), schema: () => ({ rpc }) } as unknown as SupabaseClient;
  return { asked, stored, calls: projectCalls(client) };
}
const real = globalThis.fetch;
after(() => void (globalThis.fetch = real));

test('a record too big for a row goes as a file named by its bytes, and the row says which', async () => {
  const { asked, stored, calls } = stub({
    add_project_file: (a) => ({ url: `https://files.test/${String(a.p_name)}` }),
    push_project: (a) => ({ written: Object.fromEntries((a.p_records as { id: string }[]).map((r, i) => [r.id, i + 1])), refused: [] }),
  });
  const big = sealed(ROW_MOST + 1);
  const answer = await calls.pushProject(P, 1, [{ id: hex('a'), base: 0, sealed: sealed(ROW_MOST) }, { id: hex('b'), base: 3, sealed: big }]);
  assert.deepEqual(answer, { written: { [hex('a')]: 1, [hex('b')]: 2 }, refused: [] });
  const name = createHash('sha256').update(big).digest('hex').slice(0, 32);
  assert.deepEqual(stored.get(`https://files.test/r/${name}`), big);
  const push = asked.find((c) => c.name === 'push_project')!.args;
  assert.deepEqual(push.p_records, [{ id: hex('a'), base: 0, sealed: toBase64(sealed(ROW_MOST)) }, { id: hex('b'), base: 3, file: name }]);
});

test('many records go in calls of a fair size', async () => {
  const { asked, calls } = stub({ push_project: () => ({ written: {}, refused: [] }) });
  await calls.pushProject(P, 1, Array.from({ length: 150 }, (_, i) => ({ id: i.toString(16).padStart(32, '0'), base: 0, sealed: sealed(30_000) })));
  const sizes = asked.map((c) => (c.args.p_records as unknown[]).length);
  assert.equal(sizes.reduce((a, b) => a + b, 0), 150);
  assert.ok(sizes.length >= 3 && sizes.every((n) => n <= 53), String(sizes));
});

test('coming back, a file’s record is fetched from its address; one replaced just then is asked for again, and no half page is taken', async () => {
  let round = 0;
  const s = stub({
    pull_project: () => [
      { id: hex('a'), version: 4, sealed: toBase64(sealed(40)) },
      { id: hex('b'), version: 5, file: hex('c'), url: ++round > 1 ? 'https://files.test/there' : 'https://files.test/gone' },
    ],
  });
  s.stored.set('https://files.test/there', sealed(90, 1));
  const page = await s.calls.pullProject(P, 3);
  assert.equal(round, 2);
  assert.equal(page.cursor, 5);
  assert.deepEqual(page.rows.map((r) => [r.version, r.sealed.length]), [[4, 40], [5, 90]]);
  s.stored.clear();
  await assert.rejects(s.calls.pullProject(P, 3), CloudError);
  assert.deepEqual(await stub({ pull_project: () => [] }).calls.pullProject(P, 9), { rows: [], cursor: 9 });
});

test('full is told apart; a new key, and an answer that isn’t one, are errors', async () => {
  const full = stub({
    push_project: () => {
      throw Object.assign(new Error('no room'), { code: '54000', hint: 'full' });
    },
  });
  const put = [{ id: hex('a'), base: 0, sealed: sealed(40) }];
  await assert.rejects(full.calls.pushProject(P, 1, put), isFull);
  await assert.rejects(stub({ push_project: () => ({ key_changed: 2 }) }).calls.pushProject(P, 1, put), (e) => e instanceof CloudError && !isFull(e));
  await assert.rejects(stub({ push_project: () => 'ok' }).calls.pushProject(P, 1, put), CloudError);
  await assert.rejects(stub({ my_projects: () => [{ id: 'x' }] }).calls.projects(), CloudError);
});
