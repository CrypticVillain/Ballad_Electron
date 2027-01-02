import '@/lib/test-env';
/**
 * The window's side of sync (docs/writing-sync.md, phase 0): a newer Ballad's vault isn't opened or saved over,
 * Delete Forever is remembered, a change is never stamped older than what it changes, and what a sync settled is
 * taken only where nothing changed meanwhile and nobody's typing (main/sync/bench.ts stands in for this in its tests).
 */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { registerEditor, type OpenEditor } from '@/components/editor/open';
import { emptyVault, VAULT_VERSION, type Scene, type Vault } from '@/lib/model';
import type { SyncChange } from '../../../shared/sync/take';
import { keyed, TYPING_MS } from './typing';
import { useVault } from './vault';

let file: string | null = null;
let saves = 0;
const relayed: unknown[] = [];
Object.assign(globalThis, {
  window: Object.assign((globalThis as { window?: object }).window ?? {}, {
    api: {
      vault: {
        load: async () => file,
        save: async (json: string) => {
          saves++;
          file = json;
        },
      },
      table: { relay: (c: unknown) => relayed.push(c) },
    },
  }),
});

const store = () => useVault.getState();
const saved = () => JSON.parse(file!) as Vault;
const scene = (id: string, text: string, updatedAt = '2026-12-20T10:00:00.000Z') => ({ id, createdAt: updatedAt, updatedAt, deletedAt: null, bookId: 'b1', partId: 'p1', title: id, text, content: [text] }) as unknown as Scene;
const change = (before: Scene | null, record: Scene | null, more: Partial<SyncChange> = {}): SyncChange => ({ collection: 'scenes', id: (before ?? record)!.id, before, record, ...more });

beforeEach(async () => {
  file = JSON.stringify({ ...emptyVault(), scenes: { s1: scene('s1', 'One.'), s2: scene('s2', 'Two.') } });
  await store().load();
  useVault.setState({ newer: null });
  saves = 0;
  relayed.length = 0;
});

test('a newer Ballad’s vault isn’t opened, and nothing’s saved over it', async () => {
  const newer = JSON.stringify({ version: VAULT_VERSION + 1, scenes: { s1: { odd: true } } });
  file = newer;
  assert.deepEqual(await store().load(), { fresh: false, newer: true });
  assert.equal(store().newer, VAULT_VERSION + 1);
  store().put('scenes', scene('s9', 'x'));
  await store().flush();
  assert.deepEqual(await store().takeSync([change(null, scene('s8', 'y'))], { project: 'w', mark: 'a:1' }), { taken: [] });
  assert.equal(file, newer);
});

test('Delete Forever is remembered until the record’s back, and for half a year', async () => {
  store().purge('scenes', 's1');
  assert.ok(store().vault.deleted['scenes/s1']);
  store().put('scenes', scene('s1', 'Back.'));
  assert.equal(store().vault.deleted['scenes/s1'], undefined);
  // From Play's window too, but not the table's passing things.
  store().applyRemote([{ collection: 'scenes', id: 's2', record: null }, { collection: 'tableLog', id: 't', record: null }]);
  assert.deepEqual(Object.keys(store().vault.deleted), ['scenes/s2']);
  file = JSON.stringify({ ...emptyVault(), deleted: { 'scenes/old': '2020-01-01T00:00:00.000Z', 'scenes/new': new Date().toISOString() } });
  await store().load();
  assert.deepEqual(Object.keys(store().vault.deleted), ['scenes/new']);
});

test('a change is later than what it changes, whatever this computer’s clock says', () => {
  const ahead = '2099-01-01T00:00:00.000Z';
  store().put('scenes', scene('s3', 'From a fast clock.', ahead));
  const at = () => store().vault.scenes.s3!.updatedAt;
  for (const act of [() => store().patch('scenes', 's3', { title: 'x' }), () => store().remove('scenes', 's3'), () => store().restore('scenes', 's3'), () => store().put('scenes', scene('s3', 'again'))]) {
    const was = at();
    act();
    assert.ok(at() > was);
  }
});

test('a sync’s changes are taken where nothing changed meanwhile, and are on the disk, with its mark, when it’s told', async () => {
  const { s1, s2 } = store().vault.scenes;
  store().patch('scenes', 's2', { text: 'Typed just now.' });
  const r = await store().takeSync(
    [
      change(s1!, scene('s1', 'New.')),
      change(s2!, scene('s2', 'Too late.')),
      change(null, scene('s2-copy', 'Goes with it.'), { needs: 'scenes/s2' }),
      change(null, scene('s5', 'Added.')),
      { collection: 'deleted', id: 'x', before: null, record: {} },
      { collection: '__proto__', id: 'x', before: null, record: {} },
    ],
    { project: 'w1', mark: 'a:1' },
  );
  assert.deepEqual(r.taken, ['scenes/s1', 'scenes/s5']);
  assert.deepEqual(Object.values(saved().scenes).map((s) => s.text).sort(), ['Added.', 'New.', 'Typed just now.']);
  assert.deepEqual(saved().synced, { w1: 'a:1' });
  // Play's window is told too.
  assert.ok(relayed.some((c) => (c as { id: string }[]).some((x) => x.id === 's5')));
  // The mark alone is written as well.
  await store().takeSync([], { project: 'w1', mark: 'a:2' });
  assert.deepEqual(saved().synced, { w1: 'a:2' });
  // What the sync deleted was the other computer's Delete Forever, not one of ours.
  await store().takeSync([change(saved().scenes.s1!, null)]);
  assert.equal(saved().scenes.s1, undefined);
  assert.equal(saves >= 3, true);
});

test('a scene somebody’s typing in is left; one that’s open is shown its new text', async () => {
  let typing = true;
  const shown: unknown[] = [];
  const off = registerEditor({ sceneId: 's1', flush: () => {}, typing: () => typing, reload: (c) => shown.push(c) } as unknown as OpenEditor);
  const s1 = store().vault.scenes.s1!;
  assert.deepEqual(await store().takeSync([change(s1, scene('s1', 'New.'))]), { taken: [] });
  typing = false;
  assert.deepEqual(await store().takeSync([change(s1, scene('s1', 'New.'))]), { taken: ['scenes/s1'] });
  assert.deepEqual(shown, [['New.']]);
  off();
});

test('a record a field of which is being typed in is left until a pause; changed by a button, it isn’t', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-20T12:00:00.000Z') });
  const now = () => store().vault.scenes.s1!;
  const take = async () => {
    const answer = store().takeSync([change(now(), { ...now(), title: 'From elsewhere' } as Scene)]);
    t.mock.timers.tick(0);
    return (await answer).taken;
  };
  keyed();
  store().patch('scenes', 's1', { note: 'Typed' });
  t.mock.timers.tick(1);
  assert.deepEqual(await take(), []);
  t.mock.timers.tick(TYPING_MS);
  assert.deepEqual(await take(), ['scenes/s1']);
  assert.equal(now().note, 'Typed');
  store().patch('scenes', 's1', { status: 'done' as Scene['status'] });
  assert.deepEqual(await take(), ['scenes/s1']);
});
