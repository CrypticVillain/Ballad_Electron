import '@/lib/test-env';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { addRelationship, createEntry, createPc, createScene, createWorld, logWords, trash, updateRecord, updateScene, updateWorld } from '@/lib/actions';
import { emptyVault, live, VAULT_VERSION, type Vault } from '@/lib/model';
import { seedStarterContent } from '@/lib/seed';
import { useVault } from '@/stores/vault';
import { createBoard } from '@/writing/boards/actions';
import { newCard } from '@/writing/boards/edit';
import { addWorlds, filesNamed, readBackup, remap } from './backup';

const vault = () => useVault.getState().vault;
beforeEach(() => useVault.setState({ vault: emptyVault() }));

const json = (v: unknown) => JSON.stringify(v);
const error = (text: string) => {
  const read = readBackup(text);
  assert.equal(read.ok, false, text.slice(0, 80));
  return (read as { error: string }).error;
};

test('the starter content, exported, reads back whole', () => {
  seedStarterContent();
  const read = readBackup(json(vault()));
  assert.ok(read.ok, read.ok ? '' : read.error);
  assert.equal(read.summary.version, VAULT_VERSION);
  assert.deepEqual(read.summary.worlds.map((w) => w.section), ['writing', 'film', 'tabletop']);
  assert.ok(read.summary.worlds[0]!.counts.some((c) => c.label === 'Scenes' && c.n > 0));
  assert.ok(read.summary.characters >= 1, 'Wren, in no campaign');
  assert.deepEqual(read.vault, JSON.parse(json(vault())), 'nothing changes on the way');
});

test('not Ballad’s, newer, or damaged: refused, saying why', () => {
  assert.match(error('not json'), /isn’t JSON/);
  assert.match(error('[]'), /isn’t a Ballad backup/);
  assert.match(error(json({ workspaces: {} })), /isn’t a Ballad backup/);
  assert.match(error(json({ worlds: {} })), /isn’t a Ballad backup/, 'worlds alone could be anything');
  assert.match(error(json({ version: 'five', worlds: {}, books: {} })), /isn’t a Ballad backup/);
  assert.match(error(json({ version: VAULT_VERSION + 1, worlds: {}, books: {} })), new RegExp(`newer Ballad.*version ${VAULT_VERSION + 1}.*up to ${VAULT_VERSION}`));
  assert.match(error(json({ version: 5, worlds: {}, books: [] })), /books aren’t a list of records/);
  assert.match(error(json({ version: 5, worlds: {}, books: { b1: 'x' } })), /books isn’t a record/);
  assert.match(error(json({ version: 5, worlds: {}, books: { b1: { id: 'b2' } } })), /wrong id/);
  assert.match(error(json({ version: 5, worlds: {}, books: { b1: { id: 7 } } })), /wrong id/);
  assert.match(error(json({ version: 5, worlds: {}, books: { constructor: { id: 'constructor' } } })), /wrong id/);
  const t = '2026-01-01T00:00:00.000Z';
  const world = { id: 'w1', createdAt: t, updatedAt: t, name: 'Glass', section: 'writing', genre: '', era: '', summary: '', order: 0 };
  assert.match(error(json({ version: 5, worlds: { w1: { ...world, name: 42 } }, books: {} })), /world “42” has no proper name/);
  assert.match(error(json({ version: 5, worlds: { w1: { ...world, section: 'opera' } }, books: {} })), /section Ballad doesn’t have/);
  assert.match(error(json({ version: 5, worlds: { w1: { ...world, updatedAt: {} } }, books: {} })), /wrong updatedAt/);
  const scene = { id: 's1', createdAt: t, updatedAt: t, bookId: 'b', partId: 'p', title: 'x', content: [], links: [], text: '' };
  assert.match(error(json({ version: 5, worlds: { w1: world }, scenes: { s1: { ...scene, links: [1] } } })), /links \(it should be a list of text\)/);
  assert.match(error(json({ version: 5, worlds: { w1: world }, scenes: { s1: { ...scene, content: 'oops' } } })), /no proper content/);
  // Play's random tables and macros: what the Tables page and the hotbar read.
  const table = { id: 'r1', createdAt: t, updatedAt: t, worldId: 'w1', name: 'Weather', mode: 'weight', die: 'd6', rows: [] };
  assert.match(error(json({ version: 5, worlds: { w1: world }, books: {}, randomTables: { r1: { ...table, rows: 'rain' } } })), /no proper rows/);
  const macro = { id: 'm1', createdAt: t, updatedAt: t, worldId: 'w1', accountId: 'a', name: 'Attack', text: '/r 1d20', order: 0 };
  assert.match(error(json({ version: 5, worlds: { w1: world }, books: {}, macros: { m1: { ...macro, text: 5 } } })), /no proper text/);
  assert.ok(readBackup(json({ version: 5, worlds: { w1: world }, books: {}, randomTables: { r1: table }, macros: { m1: macro } })).ok, 'whole ones are taken');
});

test('hostile: __proto__ anywhere, absurd nesting', () => {
  const t = '2026-01-01T00:00:00.000Z';
  assert.match(error('{"version":5,"worlds":{},"books":{"__proto__":{"id":"__proto__"}}}'), /wrong id|__proto__/);
  const nested = `{"version":5,"worlds":{"w1":{"id":"w1","createdAt":"${t}","updatedAt":"${t}","name":"x","section":"writing","order":0,"summary":"a","extra":{"__proto__":{"polluted":true}}}},"books":{}}`;
  assert.match(error(nested), /__proto__/);
  assert.equal(({} as { polluted?: boolean }).polluted, undefined, 'nothing reached Object.prototype');
  const deep = `{"version":5,"books":{},"worlds":{"w1":{"id":"w1","name":"x","section":"writing","order":0,"x":${'['.repeat(5000)}${']'.repeat(5000)}}}}`;
  assert.match(error(deep), /nested deeper/);
});

test('an older vault is brought up to date as it’s read', () => {
  const t = '2026-01-01T00:00:00.000Z';
  const old = { version: 4, worlds: { w1: { id: 'w1', createdAt: t, updatedAt: t, name: 'Lantern', section: 'dnd', genre: '', era: '', summary: '', order: 0, dnd: { nextSession: '', ruleset: '5e' } } }, books: {} };
  const read = readBackup(json(old));
  assert.ok(read.ok, read.ok ? '' : read.error);
  assert.equal(read.vault.worlds.w1!.section, 'tabletop');
  assert.equal(read.vault.version, VAULT_VERSION);
  assert.deepEqual(read.vault.boards, {}, 'collections it didn’t have yet are there, empty');
});

/** A world with links of every sort between its records, and a character of yours in no campaign. */
function backupVault(): Vault {
  const { world, scene } = createWorld({ name: 'Glass', section: 'writing' });
  const mara = createEntry(world.id, 'character', { name: 'Mara', image: 'mara.webp' });
  const tomas = createEntry(world.id, 'character', { name: 'Tomas' });
  addRelationship(world.id, mara.id, tomas.id, 'Sister');
  updateWorld(world.id, { web: { [mara.id]: { x: 0.2, y: 0.4 } } });
  updateScene(scene.id, { title: 'The Lighthouse', povId: mara.id, links: [mara.id], content: [{ id: 'blk', type: 'paragraph', content: [{ type: 'mention', props: { entryId: mara.id, name: 'Mara' } }] }] });
  createScene(scene.bookId, scene.partId, { title: 'Gone' });
  createBoard(world.id, { name: 'Plot', cards: [newCard({ x: 0, y: 0 }, { ref: { kind: 'entry', id: mara.id } })] });
  const gone = createEntry(world.id, 'character', { name: 'Deleted One' });
  trash('entries', gone.id);
  const wren = createPc(null, { name: 'Wren', mine: true });
  logWords(500);
  const campaign = createWorld({ name: 'Lantern', section: 'tabletop' }).world;
  updateRecord('worlds', campaign.id, { tabletop: { nextSession: '', ruleset: 'srd-5.2', members: [{ accountId: 'someone' }], invites: [{ email: 'a@b.c', sentAt: '' }] } });
  createPc(campaign.id, { name: 'Brin', ownerAccountId: 'someone' });
  void wren;
  return structuredClone(vault());
}

test('Add Its Worlds: copies beside what’s here, every id new, every link pointed at its copy; nothing here changes', () => {
  const backup = backupVault();
  useVault.setState({ vault: emptyVault() });
  const mine = createWorld({ name: 'Glass', section: 'writing' }).world;
  const before = structuredClone(vault());
  const read = readBackup(json(backup));
  assert.ok(read.ok);
  const { vault: out, worlds, characters } = addWorlds(vault(), read.vault);
  assert.deepEqual(vault(), before, 'the vault passed in isn’t touched');
  for (const c of Object.keys(before) as (keyof Vault)[]) if (c !== 'version') for (const [id, r] of Object.entries(before[c])) assert.deepEqual((out[c] as Record<string, unknown>)[id], r, `${c} ${id} kept as it was`);

  assert.deepEqual(worlds.map((w) => w.name).sort(), ['Glass (From Backup)', 'Lantern']);
  assert.equal(characters, 1);
  const glass = worlds.find((w) => w.name === 'Glass (From Backup)')!;
  assert.ok(!backup.worlds[glass.id], 'a new id');
  assert.ok(glass.order > out.worlds[mine.id]!.order, 'after the worlds here');
  const entries = live(out.entries).filter((e) => e.worldId === glass.id);
  assert.deepEqual(entries.map((e) => e.name).sort(), ['Mara', 'Tomas'], 'the deleted one stays behind');
  const mara = entries.find((e) => e.name === 'Mara')!;
  const tomas = entries.find((e) => e.name === 'Tomas')!;
  assert.equal(mara.image, 'mara.webp', 'pictures are files: their names are kept');
  const rel = live(out.relationships).find((r) => r.worldId === glass.id)!;
  assert.deepEqual([rel.fromId, rel.toId], [mara.id, tomas.id]);
  assert.deepEqual(Object.keys(glass.web!), [mara.id], 'keys that are ids too');
  const book = live(out.books).find((b) => b.worldId === glass.id)!;
  const scenes = live(out.scenes).filter((s) => s.bookId === book.id);
  assert.equal(scenes.length, 2);
  const lighthouse = scenes.find((s) => s.title === 'The Lighthouse')!;
  assert.equal(lighthouse.povId, mara.id);
  assert.deepEqual(lighthouse.links, [mara.id]);
  assert.equal((lighthouse.content[0] as { content: { props: { entryId: string } }[] }).content[0]!.props.entryId, mara.id, 'a mention in the text');
  assert.equal(out.parts[lighthouse.partId]!.bookId, book.id);
  const board = live(out.boards).find((b) => b.worldId === glass.id)!;
  assert.equal(board.cards[0]!.ref!.id, mara.id);

  const lantern = worlds.find((w) => w.name === 'Lantern')!;
  assert.deepEqual(lantern.tabletop?.members, [], 'no one else’s table');
  assert.deepEqual(lantern.tabletop?.invites, []);
  assert.equal(lantern.tabletop?.ruleset, 'srd-5.2', 'its ruleset comes along');
  const brin = live(out.pcs).find((p) => p.name === 'Brin')!;
  assert.equal(brin.worldId, lantern.id);
  assert.equal(brin.ownerAccountId, undefined);
  const wren = live(out.pcs).find((p) => p.name === 'Wren')!;
  assert.equal(wren.worldId, null);
  assert.equal(wren.mine, true);
  assert.equal(wren.ruleset, 'srd-5.2', 'a character in no campaign keeps their own ruleset');
  assert.deepEqual(out.days, before.days, 'the writing log isn’t added to');

  // Added twice: two copies, no id shared.
  const again = addWorlds(out, read.vault);
  assert.equal(live(again.vault.worlds).length, 5);
  assert.equal(new Set(live(again.vault.entries).map((e) => e.id)).size, live(again.vault.entries).length);
});

test('remap: only whole ids, in values and keys; files named are counted', () => {
  const map = new Map([['a', 'A']]);
  assert.deepEqual(remap({ a: ['a', 'abc', { x: 'a', y: 1 }] }, map), { A: ['A', 'abc', { x: 'A', y: 1 }] });
  const v = emptyVault();
  v.entries.e = { image: 'one.webp', photos: ['two.png', 'data:image/png;base64,xx'] } as never;
  v.music.m = { file: 'three.mp3' } as never;
  assert.deepEqual([...filesNamed(v)].sort(), ['one.webp', 'three.mp3', 'two.png']);
});
