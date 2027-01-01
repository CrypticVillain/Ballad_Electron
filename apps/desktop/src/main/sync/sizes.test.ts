/**
 * How big real projects are once they're sealed, and how long a sync of one takes (docs/writing-sync.md, decision 10):
 * a 100,000-word novel, a feature script, a board of 500 cards. SYNC_TALK=1 says the numbers; the test holds them to
 * what the plan counts on.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VAULT_VERSION } from '../../shared/vaultVersion';
import type { VaultFile } from '../table/transport';
import { Computer, newKeys, Time } from './bench';
import { FakeProjectServer } from './fakeServer';
import type { ProjectServer } from './server';

const at = '2026-12-01T09:00:00.000Z';
// Made-up prose that packs about as small as English does: 8,000 words, the common ones short and far more frequent
// (Zipf's law). Repeating a few words would pack to almost nothing and say nothing about a real book.
let seed = 7;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const letters = 'eeeeeeeeeeeetttttttttaaaaaaaaooooooooiiiiiiinnnnnnnsssssshhhhhhrrrrrrddddlllluuucccmmmwwffggyyppbbvk';
const VOCABULARY = Array.from({ length: 8000 }, (_, i) => Array.from({ length: Math.max(1, Math.round(1.5 + Math.log2(i + 2) * 0.45 + random() * 2)) }, () => letters[Math.floor(random() * letters.length)]).join(''));
const words = (many: number) => Array.from({ length: many }, () => VOCABULARY[Math.floor(Math.exp(random() * Math.log(VOCABULARY.length))) - 1] ?? 'the').join(' ');
const uuid = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(random() * 16).toString(16));
const rec = (id: string, more: object) => [id, { id, createdAt: at, updatedAt: at, deletedAt: null, ...more }] as const;
// As BlockNote saves a paragraph.
const block = (type: string, text: string) => ({ id: uuid(), type, props: { backgroundColor: 'default', textColor: 'default', textAlignment: 'left' }, content: [{ type: 'text', text, styles: {} }], children: [] });
const scene = (i: number, blocks: ReturnType<typeof block>[]) => {
  const text = blocks.map((b) => b.content[0]!.text).join('\n');
  return rec(`s${i}`, { bookId: 'b1', partId: `p${i % 10}`, title: `Scene ${i}`, status: 'draft', order: i, povId: null, placeId: null, when: '', note: words(12), targetWords: 0, content: blocks, text, words: text.split(/\s+/).length, mentions: [] });
};
const project = (section: string, more: object): VaultFile =>
  ({
    version: VAULT_VERSION,
    worlds: Object.fromEntries([rec('w1', { section, name: 'Big', order: 0 })]),
    books: Object.fromEntries([rec('b1', { worldId: 'w1', title: 'Big', order: 0 })]),
    parts: Object.fromEntries(Array.from({ length: 10 }, (_, i) => rec(`p${i}`, { bookId: 'b1', title: `${i}`, order: i }))),
    ...more,
  }) as unknown as VaultFile;

const novel = () =>
  project('writing', {
    scenes: Object.fromEntries(Array.from({ length: 50 }, (_, i) => scene(i, Array.from({ length: 25 }, () => block('paragraph', words(80)))))),
    entries: Object.fromEntries(Array.from({ length: 120 }, (_, i) => rec(`e${i}`, { worldId: 'w1', kind: 'character', name: words(2), about: words(80) }))),
  });
const script = () =>
  project('film', {
    scenes: Object.fromEntries(Array.from({ length: 110 }, (_, i) => scene(i, [block('heading', 'INT. LIGHTHOUSE - NIGHT'), ...Array.from({ length: 8 }, () => [block('action', words(14)), block('character', 'INES'), block('dialogue', words(9))]).flat()]))),
    shots: Object.fromEntries(Array.from({ length: 400 }, (_, i) => rec(`sh${i}`, { worldId: 'w1', sceneId: `s${i % 110}`, size: 'MS', description: words(12), order: i }))),
  });
const board = () => project('writing', { boards: Object.fromEntries([rec('bd1', { worldId: 'w1', name: 'Plot', order: 0, cards: Array.from({ length: 500 }, (_, i) => ({ id: `card-${i}`, x: i * 31, y: i * 17, w: 220, h: 120, color: i % 6, text: words(25) })), frames: [], lines: Array.from({ length: 300 }, (_, i) => ({ id: `line-${i}`, from: `card-${i}`, to: `card-${i + 1}` })) })]) });

for (const [name, make, most, edit] of [
  ['a novel of 100,000 words', novel, 3_000_000, (c: Computer) => c.patch('scenes', 's7', { title: 'Renamed' })],
  ['a feature script', script, 3_000_000, (c: Computer) => c.patch('scenes', 's7', { title: 'Renamed' })],
  ['a board of 500 cards', board, 400_000, (c: Computer) => c.patch('boards', 'bd1', { name: 'Renamed' })],
] as const) {
  test(`${name}: its size, and a sync of it`, async () => {
    const server = new FakeProjectServer();
    let sent = 0;
    let got = 0;
    const line: ProjectServer = {
      pull: async (...a) => {
        const r = await server.pull(...a);
        got += r.rows.reduce((t, x) => t + x.sealed.length, 0);
        return r;
      },
      push: (p, puts) => {
        sent += puts.reduce((t, x) => t + x.sealed.length, 0);
        return server.push(p, puts);
      },
    };
    const [keys, time] = [newKeys(), new Time()];
    const vault = make();
    const laptop = new Computer('Laptop', line, 'w1', keys, time, vault);
    const desktop = new Computer('Desktop', line, 'w1', keys, time);
    const timed = async (what: () => Promise<unknown>) => {
      const from = performance.now();
      await what();
      return Math.round(performance.now() - from);
    };
    const up = await timed(() => laptop.sync.run());
    const first = sent;
    const down = await timed(() => desktop.sync.run());
    const { records, bytes } = server.size('w1');
    sent = got = 0;
    time.pass();
    edit(laptop);
    const change = await timed(() => laptop.sync.run());
    const one = sent;
    got = 0;
    await desktop.sync.run();
    const idle = await timed(() => desktop.sync.run());
    if (process.env.SYNC_TALK) console.log(name, { vault: JSON.stringify(vault).length, records, stored: bytes, firstSent: first, up, down, change, oneChangeSent: one, oneChangeGot: got, idle, state: JSON.stringify(desktop.sync.state).length });
    assert.ok(bytes < most, `${bytes} bytes`);
    assert.ok(one < 150_000, `a change sends ${one} bytes`);
    // (Far above what it takes, so a busy computer doesn't fail it.)
    assert.ok(up < 20_000 && down < 20_000 && idle < 5_000, `${up}, ${down} and ${idle} ms`);
    assert.deepEqual((await desktop.sync.run()).taken, 0);
  });
}
