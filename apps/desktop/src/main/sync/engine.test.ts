/**
 * One project on two computers, case by case (docs/writing-sync.md, phase 0 and rule 4), through a cloud in memory.
 * random.test.ts does the same with thousands of edits nobody chose.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canon } from '../../shared/canon';
import { sealRecord, recordId } from '../../shared/cloud/seal';
import { VAULT_VERSION } from '../../shared/vaultVersion';
import { Computer, Crash, pair, smallProject, sceneText } from './bench';
import { LOST_LABEL } from './engine';
import { outward, projectRecords } from './project';

const same = (a: Computer, b: Computer) => {
  const show = (c: Computer) => Object.fromEntries([...projectRecords(c.window, 'w1')].sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, r]) => [k, JSON.parse(canon(outward(k.split('/')[0]!, r, c.local, 'me')))]));
  assert.deepEqual(show(a), show(b));
};
const textOf = (c: Computer, id: string) => c.get('scenes', id)?.text;
const revisions = (c: Computer, sceneId: string) => c.all('revisions').filter((r) => r.sceneId === sceneId);

test('a project goes to the other computer whole, after a copy of the vault was kept', async () => {
  const { laptop, desktop, both } = pair();
  await both();
  same(laptop, desktop);
  assert.equal(projectRecords(desktop.window, 'w1').size, 9);
  assert.equal(laptop.copies.length, 1);
  assert.equal(desktop.copies.length, 1);
  assert.deepEqual(await desktop.sync.run(), { status: 'in step', taken: 0, sent: 0, waiting: 0, tooBig: [] });
});

test('changes to different scenes both arrive', async () => {
  const { laptop, desktop, both } = pair();
  await both();
  laptop.write('s1', 'The lamp burned.');
  desktop.write('s2', 'Ines fell.');
  await both();
  same(laptop, desktop);
  assert.equal(textOf(desktop, 's1'), 'The lamp burned.');
  assert.equal(textOf(laptop, 's2'), 'Ines fell.');
  assert.equal(laptop.all('revisions').length, 0);
});

test('the same scene changed on both: the newer wins, the other is a revision on both', async () => {
  for (const first of ['laptop', 'desktop'] as const) {
    const p = pair();
    await p.both();
    p.laptop.write('s1', 'Older words.');
    p.time.pass();
    p.desktop.write('s1', 'Newer words.');
    await p[first].sync.run();
    await p.both();
    same(p.laptop, p.desktop);
    assert.equal(textOf(p.laptop, 's1'), 'Newer words.');
    const kept = revisions(p.laptop, 's1');
    assert.deepEqual(kept.map((r) => [r.text, r.label]), [['Older words.', LOST_LABEL]]);
  }
});

test('a board changed on both: the one that lost is a copy beside it', async () => {
  const { laptop, desktop, time, both } = pair();
  await both();
  const card = (text: string) => ({ cards: [{ id: 'c1', text, x: 0, y: 0, w: 100, h: 60, color: 0 }] });
  laptop.patch('boards', 'bd1', card('From the laptop'));
  time.pass();
  desktop.patch('boards', 'bd1', card('From the desktop'));
  await desktop.sync.run();
  await both();
  same(laptop, desktop);
  assert.deepEqual(laptop.all('boards').map((b) => [b.name, (b.cards as { text: string }[])[0]!.text]).sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1)), [
    ['Plot', 'From the desktop'],
    ['Plot (Changed On Laptop)', 'From the laptop'],
  ]);
});

test('the project’s own record is merged field by field, and how the sidebars are arranged stays on each computer', async () => {
  const { laptop, desktop, time, both } = pair();
  await both();
  laptop.patch('worlds', 'w1', { name: 'The Glass Isles', layouts: { place: { spaces: ['mine'] } } });
  time.pass();
  desktop.patch('worlds', 'w1', { genre: 'Gothic', calendar: { months: ['Frost', 'Thaw', 'Ember'], days: 7 } });
  await both();
  same(laptop, desktop);
  const w = desktop.get('worlds', 'w1')!;
  assert.deepEqual([w.name, w.genre, (w.calendar as { months: string[] }).months.length], ['The Glass Isles', 'Gothic', 3]);
  assert.equal(w.layouts, undefined);
  assert.deepEqual(laptop.get('worlds', 'w1')!.layouts, { place: { spaces: ['mine'] } });
});

test('Delete Forever goes to the other computer; a change there beats it', async () => {
  const { laptop, desktop, time, both } = pair();
  await both();
  laptop.purge('scenes', 's1');
  laptop.purge('scenes', 's2');
  time.pass();
  desktop.write('s2', 'Ines climbed higher.');
  await both();
  same(laptop, desktop);
  assert.equal(desktop.get('scenes', 's1'), null);
  assert.equal(textOf(laptop, 's2'), 'Ines climbed higher.');
});

test('a scene written in a book deleted elsewhere keeps the book and its part', async () => {
  for (const first of ['laptop', 'desktop'] as const) {
    const p = pair();
    await p.both();
    for (const [c, id] of [['scenes', 's1'], ['scenes', 's2'], ['scenes', 's3'], ['parts', 'p1'], ['parts', 'p2'], ['books', 'b1']] as const) p.laptop.purge(c, id);
    p.time.pass();
    p.desktop.put('scenes', { id: 's9', bookId: 'b1', partId: 'p2', title: 'New', order: 5, ...sceneText('Written meanwhile.') });
    await p[first].sync.run();
    await p.both();
    same(p.laptop, p.desktop);
    assert.equal(textOf(p.laptop, 's9'), 'Written meanwhile.');
    assert.ok(p.laptop.get('books', 'b1') && p.laptop.get('parts', 'p2'));
    assert.equal(p.laptop.get('scenes', 's3'), null);
    assert.equal(p.laptop.get('parts', 'p1'), null);
  }
});

test('a part deleted for good on both, a scene still in it on one: the part comes back with the scene', async () => {
  const { laptop, desktop, both } = pair();
  await both();
  for (const id of ['s1', 's2']) laptop.purge('scenes', id);
  laptop.purge('parts', 'p1');
  await laptop.sync.run();
  desktop.write('s1', 'Still here.');
  desktop.purge('parts', 'p1');
  await both();
  same(laptop, desktop);
  assert.equal(textOf(laptop, 's1'), 'Still here.');
  assert.ok(laptop.get('parts', 'p1'));
});

test('a book in the Trash, a scene added to it elsewhere, then deleted for good: it comes back with the scene', async () => {
  const { laptop, desktop, both } = pair();
  await both();
  laptop.trash('books', 'b1');
  await both();
  desktop.put('scenes', { id: 's9', bookId: 'b1', partId: 'p1', title: 'New', order: 5, ...sceneText('Kept.') });
  await both();
  laptop.purge('books', 'b1');
  await both();
  same(laptop, desktop);
  assert.equal(laptop.get('books', 'b1')?.deletedAt, null);
});

test('what’s missing without having been deleted is put back, and never deleted elsewhere', async () => {
  const { laptop, desktop, both } = pair();
  await both();
  desktop.window = { version: VAULT_VERSION };
  await both();
  same(laptop, desktop);
  assert.equal(projectRecords(laptop.window, 'w1').size, 9);
});

test('a backup put back is brought up to date; what it has that never synced goes', async () => {
  const { laptop, desktop, both } = pair();
  await both();
  const backup = JSON.stringify(desktop.window);
  desktop.write('s1', 'Much newer.');
  await both();
  desktop.window = JSON.parse(backup);
  desktop.write('s3', 'Written after going back.');
  await both();
  same(laptop, desktop);
  assert.equal(textOf(laptop, 's1'), 'Much newer.');
  assert.equal(textOf(laptop, 's3'), 'Written after going back.');
});

test('a backup put back, then written in before it syncs: both what was written and what it had been are kept', async () => {
  const { laptop, desktop, time, both } = pair();
  await both();
  const backup = JSON.stringify(desktop.window);
  desktop.write('s1', 'Much newer.');
  await both();
  desktop.window = JSON.parse(backup);
  time.pass(60_000);
  desktop.write('s1', 'Written in the old copy.');
  await both();
  same(laptop, desktop);
  assert.equal(textOf(laptop, 's1'), 'Written in the old copy.');
  assert.deepEqual(revisions(laptop, 's1').map((r) => r.text), ['Much newer.']);
});

test('typed in just as a restored backup is brought up to date: the old copy isn’t sent over the newer one', async () => {
  const { laptop, desktop, both } = pair();
  await both();
  const backup = JSON.stringify(desktop.window);
  desktop.write('s1', 'Much newer.');
  await both();
  desktop.window = JSON.parse(backup);
  let once = true;
  desktop.step = (at) => {
    if (at !== 'journaled' || !once) return;
    once = false;
    desktop.write('s1', 'Typed in the old copy.');
  };
  await both();
  same(laptop, desktop);
  assert.equal(textOf(laptop, 's1'), 'Typed in the old copy.');
  assert.deepEqual(revisions(laptop, 's1').map((r) => r.text), ['Much newer.']);
});

test('a clock that’s hours behind: what’s written there isn’t taken for an old backup', async () => {
  const { laptop, desktop, both } = pair(smallProject(), [3 * 3_600_000, -3 * 3_600_000]);
  await both();
  laptop.write('s1', 'From the computer that’s ahead.');
  await both();
  desktop.write('s1', 'Then from the one that’s behind.');
  await both();
  same(laptop, desktop);
  assert.equal(textOf(laptop, 's1'), 'Then from the one that’s behind.');
  assert.equal(revisions(laptop, 's1').length, 0);
});

test('a scene somebody’s typing in is left alone until they stop', async () => {
  const { laptop, desktop, time, both } = pair();
  await both();
  laptop.write('s1', 'From the laptop.');
  await laptop.sync.run();
  desktop.typing.add('s1');
  const r = await desktop.sync.run();
  assert.equal(r.waiting, 1);
  assert.equal(textOf(desktop, 's1'), 'The lamp went out.');
  time.pass();
  desktop.write('s1', 'Typed on the desktop.');
  assert.equal((await desktop.journal.list()).filter((l) => l.replaced).length, 0, 'nothing was replaced, so nothing says so');
  // What's typed there is newer: it wins without the scene being touched, still typing.
  assert.equal((await desktop.sync.run()).waiting, 0);
  assert.equal(textOf(desktop, 's1'), 'Typed on the desktop.');
  desktop.typing.clear();
  await both();
  same(laptop, desktop);
  assert.equal(textOf(laptop, 's1'), 'Typed on the desktop.');
  assert.deepEqual(revisions(laptop, 's1').map((x) => x.text), ['From the laptop.']);
});

test('something changed here between settling and taking is settled again, not written over', async () => {
  const { laptop, desktop, both } = pair();
  await both();
  laptop.write('s1', 'From the laptop.');
  await laptop.sync.run();
  let once = true;
  desktop.step = (at) => {
    if (at === 'journaled' && once) desktop.write('s1', 'Typed just then.');
    if (at === 'journaled') once = false;
  };
  await both();
  same(laptop, desktop);
  const words = [textOf(laptop, 's1'), ...revisions(laptop, 's1').map((r) => r.text)];
  assert.deepEqual(words.sort(), ['From the laptop.', 'Typed just then.']);
});

test('a crash at every step of a sync loses nothing and sends nothing old', async () => {
  for (const at of ['read', 'journaled', 'in the window', 'on the disk', 'keep', 'kept']) {
    for (let nth = 1; nth <= 3; nth++) {
      const { laptop, desktop, time, both } = pair();
      await both();
      laptop.write('s1', 'New from the laptop.');
      laptop.write('s3', 'Laptop’s sea.');
      await laptop.sync.run();
      time.pass();
      desktop.write('s2', 'New from the desktop.');
      desktop.write('s3', 'Desktop’s sea.');
      desktop.save();
      let n = 0;
      desktop.step = (s) => {
        if (s === at && ++n === nth) throw new Crash(at);
      };
      await desktop.sync.run().catch((e) => assert.ok(e instanceof Crash));
      desktop.step = () => {};
      desktop.restart();
      await both();
      same(laptop, desktop);
      assert.equal(textOf(laptop, 's1'), 'New from the laptop.', `${at} ${nth}`);
      assert.equal(textOf(laptop, 's2'), 'New from the desktop.');
      assert.equal(textOf(laptop, 's3'), 'Desktop’s sea.');
      assert.ok(revisions(laptop, 's3').some((r) => r.text === 'Laptop’s sea.'));
    }
  }
});

test('an answer that never came isn’t taken for somebody else’s change', async () => {
  const { server, laptop, desktop, both } = pair();
  await both();
  const push = server.push.bind(server);
  laptop.write('s1', 'Sent, but the answer was lost.');
  server.push = async (...a) => {
    await push(...a);
    throw new Error('offline');
  };
  await assert.rejects(laptop.sync.run());
  server.push = push;
  laptop.write('s1', 'Sent, but the answer was lost. And more.');
  laptop.save();
  laptop.restart();
  await both();
  same(laptop, desktop);
  assert.equal(textOf(desktop, 's1'), 'Sent, but the answer was lost. And more.');
  assert.equal(laptop.all('revisions').length, 0);
});

test('Undo Last Sync puts back what it replaced and deleted, leaves what you’ve written since, and goes to the others', async () => {
  const { laptop, desktop, both } = pair();
  await both();
  laptop.write('s1', 'Replaced.');
  laptop.write('s2', 'Replaced too.');
  laptop.purge('scenes', 's3');
  laptop.put('scenes', { id: 's4', bookId: 'b1', partId: 'p1', title: 'Added', order: 9, ...sceneText('Added.') });
  await laptop.sync.run();
  await desktop.sync.run();
  desktop.write('s2', 'Mine since.');
  assert.deepEqual(await desktop.sync.undoLast(), { back: 2, since: 1 });
  assert.deepEqual(['s1', 's2', 's3', 's4'].map((s) => textOf(desktop, s)), ['The lamp went out.', 'Mine since.', 'The sea was flat.', 'Added.']);
  await both();
  same(laptop, desktop);
  assert.equal(textOf(laptop, 's1'), 'The lamp went out.');
  assert.equal(textOf(laptop, 's3'), 'The sea was flat.');
  const lines = await desktop.journal.list();
  assert.ok(lines.some((l) => l.undone) && lines.some((l) => l.undo));
});

test('the journal is kept 30 days', async () => {
  const { laptop, desktop, time, both } = pair();
  await both();
  laptop.write('s1', 'One.');
  await both();
  const n = (await desktop.journal.list()).length;
  assert.ok(n >= 1);
  time.pass(29 * 86_400_000);
  await desktop.journal.prune();
  assert.equal((await desktop.journal.list()).length, n);
  time.pass(2 * 86_400_000);
  await desktop.journal.prune();
  assert.equal((await desktop.journal.list()).length, 0);
});

test('a newer Ballad’s record stops the project here, untouched both ways; one that can’t be read is skipped', async () => {
  const { server, keys, laptop, desktop, both } = pair();
  await both();
  const seal = async (key: string, env: unknown, as = key) => {
    const id = await recordId(keys, 'project:w1', as);
    const base = [...server.projects.get('w1')!.values()].find((r) => r.id === id)?.version ?? 0;
    await server.push('w1', [{ id, base, sealed: await sealRecord(new TextEncoder().encode(JSON.stringify(env)), keys, { space: 'project:w1', id, epoch: 1 }) }]);
  };
  const r = { ...laptop.get('scenes', 's1')!, text: 'Forged.', updatedAt: '2027-01-01T00:00:00.000Z' };
  // In another's place, of another project, with a key that means something to JavaScript, of a collection that's no project's.
  await seal('scenes/s1', { v: VAULT_VERSION, c: 'scenes', id: 's1', r, d: 'x' }, 'scenes/s2');
  await seal('entries/e9', { v: VAULT_VERSION, c: 'entries', id: 'e9', r: { ...r, id: 'e9', worldId: 'w2' }, d: 'x' });
  await seal('entries/e8', JSON.parse(`{"v":${VAULT_VERSION},"c":"entries","id":"e8","d":"x","r":{"id":"e8","updatedAt":"2027","worldId":"w1","x":{"constructor":1}}}`));
  await seal('spells/x', { v: VAULT_VERSION, c: 'spells', id: 'x', r: { ...r, id: 'x' }, d: 'x' });
  const before = canon(desktop.window);
  await desktop.sync.run();
  assert.equal(canon(desktop.window), before);
  assert.equal(desktop.sync.state.odd.length, 4);

  await seal('scenes/s3', { v: VAULT_VERSION + 1, c: 'scenes', id: 's3', r, d: 'x' });
  desktop.write('s1', 'Waits here.');
  const size = server.size('w1');
  assert.equal((await desktop.sync.run()).status, 'update');
  assert.deepEqual(server.size('w1'), size);
  assert.equal(textOf(desktop, 's1'), 'Waits here.');
});

test('a scene moved to another project leaves this one on every computer', async () => {
  const vault = smallProject();
  const at = '2026-12-01T09:00:00.000Z';
  Object.assign(vault.worlds!, { w2: { id: 'w2', section: 'writing', name: 'Other', createdAt: at, updatedAt: at, deletedAt: null } });
  Object.assign(vault.books as object, { b2: { id: 'b2', worldId: 'w2', title: 'Other', order: 0, createdAt: at, updatedAt: at, deletedAt: null } });
  const { laptop, desktop, both } = pair(vault);
  await both();
  laptop.patch('scenes', 's1', { bookId: 'b2', partId: 'px' });
  await both();
  assert.equal(textOf(laptop, 's1'), 'The lamp went out.');
  assert.equal(desktop.get('scenes', 's1'), null);
  laptop.patch('scenes', 's1', { bookId: 'b1', partId: 'p1' });
  await both();
  same(laptop, desktop);
  assert.equal(textOf(desktop, 's1'), 'The lamp went out.');
});

test('a project deleted here before its sync was turned on comes back, and isn’t deleted from the cloud', async () => {
  const { laptop, desktop, both } = pair();
  const deleted = Object.fromEntries([...projectRecords(laptop.window, 'w1').keys()].map((k) => [k, '2026-12-19T00:00:00.000Z']));
  desktop.window = { version: VAULT_VERSION, deleted };
  await laptop.sync.run();
  await both();
  same(laptop, desktop);
  assert.equal(projectRecords(laptop.window, 'w1').size, 9);
});

test('one scene, a board and an entry changed in different places on both: everything is on both, and nothing’s kept aside', async () => {
  for (const first of ['laptop', 'desktop'] as const) {
    const { laptop, desktop, time, both, ...p } = pair();
    laptop.write('s1', 'One here.\nTwo here.\nThree here.');
    await both();
    laptop.write('s1', 'One here, laptop.\nTwo here.\nThree here.');
    laptop.patch('scenes', 's1', { title: 'The Lamp' });
    laptop.patch('boards', 'bd1', { cards: [...(laptop.get('boards', 'bd1')!.cards as object[]), { id: 'l', text: 'Laptop', x: 1, y: 1, w: 1, h: 1, color: 0 }] });
    laptop.patch('entries', 'e1', { about: 'Older stone.' });
    time.pass();
    desktop.write('s1', 'One here.\nTwo here.\nThree here, desktop.\nFour.');
    desktop.patch('boards', 'bd1', { cards: [...(desktop.get('boards', 'bd1')!.cards as object[]), { id: 'd', text: 'Desktop', x: 2, y: 2, w: 1, h: 1, color: 0 }] });
    desktop.patch('entries', 'e1', { name: 'The Old Light' });
    const c = { laptop, desktop }[first];
    await c.sync.run();
    await both();
    same(laptop, desktop);
    assert.equal(textOf(laptop, 's1'), 'One here, laptop.\nTwo here.\nThree here, desktop.\nFour.');
    assert.equal(laptop.get('scenes', 's1')!.title, 'The Lamp');
    assert.equal(laptop.get('scenes', 's1')!.words, 9);
    assert.deepEqual((laptop.get('boards', 'bd1')!.cards as { id: string }[]).map((x) => x.id).sort(), ['c1', 'd', 'l']);
    assert.deepEqual([laptop.get('entries', 'e1')!.name, laptop.get('entries', 'e1')!.about], ['The Old Light', 'Older stone.']);
    assert.equal(laptop.all('revisions').length + laptop.all('boards').length, 1);
    // The one that brought them together says what, and that nothing met.
    const other = first === 'laptop' ? desktop : laptop;
    assert.deepEqual((await other.journal.merges('w1')).map((m) => [m.collection, m.clash]).sort(), [['boards', null], ['entries', null], ['scenes', null]]);
    assert.ok(p.server);
  }
});

test('the same paragraph changed on both: the rest still comes together, and the older version is a revision', async () => {
  const { laptop, desktop, time, both } = pair();
  laptop.write('s1', 'One here.\nTwo here.\nThree here.');
  await both();
  laptop.write('s1', 'One here.\nTwo here, laptop.\nThree here, laptop.');
  time.pass();
  desktop.write('s1', 'One here, desktop.\nTwo here, desktop.\nThree here.');
  await desktop.sync.run();
  await both();
  same(laptop, desktop);
  assert.equal(textOf(laptop, 's1'), 'One here, desktop.\nTwo here, desktop.\nThree here, laptop.');
  assert.deepEqual(revisions(desktop, 's1').map((r) => r.text), ['One here.\nTwo here, laptop.\nThree here, laptop.']);
  assert.deepEqual((await laptop.journal.merges('w1')).map((m) => m.clash), ['revision']);
});

test('a card moved on both isn’t worth a second board', async () => {
  const { laptop, desktop, time, both } = pair();
  await both();
  const card = (x: number) => ({ cards: [{ id: 'c1', text: 'Start', x, y: 0, w: 100, h: 60, color: 0 }] });
  laptop.patch('boards', 'bd1', card(10));
  time.pass();
  desktop.patch('boards', 'bd1', card(20));
  await both();
  same(laptop, desktop);
  assert.deepEqual(laptop.all('boards').map((b) => (b.cards as { x: number }[])[0]!.x), [20]);
});

test('a part put in the Trash with its scenes while one was written in elsewhere: that one and the part are out of it', async () => {
  const { laptop, desktop, time, both } = pair();
  await both();
  for (const id of ['s1', 's2']) laptop.trash('scenes', id);
  laptop.trash('parts', 'p1');
  time.pass();
  desktop.write('s1', 'The lamp burned on.');
  await both();
  same(laptop, desktop);
  assert.deepEqual([laptop.get('scenes', 's1')!.deletedAt, laptop.get('parts', 'p1')!.deletedAt], [null, null]);
  assert.ok(laptop.get('scenes', 's2')!.deletedAt);
});
