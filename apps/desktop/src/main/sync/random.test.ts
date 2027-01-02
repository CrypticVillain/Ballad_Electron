/**
 * Thousands of edits nobody chose, on two and three computers at once (docs/writing-sync.md, phase 0): they write,
 * reorder, trash, delete forever and undo, work offline for a while, crash in the middle of a sync, lose an answer,
 * go back to an old backup, and their clocks disagree by hours. Then everybody syncs, and:
 *
 *   - every computer has the same project
 *   - every word anyone wrote is in the project (its Trash, revisions and copies too) or in a computer's journal,
 *     unless that person took it out themself, or their computer never had it on its disk
 *   - no scene that isn't in the Trash is out of reach (its part or book gone)
 *
 * Each run is made from its seed: a failure names it, and SYNC_SEED=<n> runs that one alone. SYNC_RUNS and SYNC_FROM change how many, and which.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canon } from '../../shared/canon';
import { Computer, Crash, newKeys, smallProject, Time } from './bench';
import { FakeProjectServer } from './fakeServer';
import { outward, projectRecords, type Rec } from './project';
import type { ProjectServer } from './server';

const mulberry = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const WORD = /\bzq\d+\b/g;
// (A line break is \\n in JSON, which would run into the word after it.)
const wordsIn = (v: unknown): Set<string> => new Set((JSON.stringify(v ?? null).replaceAll('\\n', ' ')).match(WORD) ?? []);

async function play(seed: number, edits: number, computers: number) {
  const random = mulberry(seed);
  const pick = <T>(list: T[]): T | undefined => list[Math.floor(random() * list.length)];
  const chance = (p: number) => random() < p;
  const time = new Time();
  const keys = newKeys();
  const server = new FakeProjectServer(7);
  const written = new Set<string>();
  const excused = new Set<string>();
  // (Past the ids the project starts with.)
  let n = 100;
  const word = () => {
    const w = `zq${++n}`;
    written.add(w);
    return w;
  };

  const all: Computer[] = [];
  const offline = new Set<Computer>();
  let calm = true;
  for (let i = 0; i < computers; i++) {
    // Each reaches the server through a line of its own, that may be down, or lose the answer after the server wrote.
    const line = (): Computer => all[i]!;
    const through: ProjectServer = {
      pull: async (...a) => {
        if (offline.has(line())) throw new Crash('offline');
        return server.pull(...a);
      },
      push: async (...a) => {
        if (offline.has(line())) throw new Crash('offline');
        const answer = await server.push(...a);
        if (!calm && chance(0.05)) throw new Crash('the answer was lost');
        return answer;
      },
    };
    all.push(new Computer(['Laptop', 'Desktop', 'Attic'][i]!, through, 'w1', keys, time, i === 0 ? smallProject() : undefined, Math.floor((random() - 0.5) * 6 * 3_600_000)));
  }
  await all[0]!.sync.run();
  for (const c of all) await c.sync.run();
  calm = false;
  const backups = new Map(all.map((c) => [c, JSON.stringify(c.window)]));

  const live = (c: Computer, collection: string) => c.all(collection).filter((r) => !r.deletedAt);
  /** Something somebody does to one record: the words they took out themself are theirs to lose. */
  const on = (c: Computer, collection: string, id: string, doing: () => void) => {
    const before = wordsIn(c.get(collection, id));
    doing();
    const after = wordsIn(c.get(collection, id));
    for (const w of before) if (!after.has(w)) excused.add(w);
  };

  /** SYNC_TRACE=<word>: where it is, whenever that changes. */
  let where = '';
  const trace = async (did: string) => {
    const w = process.env.SYNC_TRACE;
    if (!w) return;
    const at: string[] = [];
    for (const c of all) {
      for (const [coll, rs] of Object.entries(c.window)) if (rs && typeof rs === 'object') for (const r of Object.values(rs as Record<string, Rec>)) if (r?.id === w || wordsIn(r).has(w)) at.push(`${c.name} ${coll}/${r.id}${r.deletedAt ? ' (trash)' : ''}`);
      for (const [k, x] of Object.entries(c.sync.state.known)) if (k.endsWith(`/${w}`) || wordsIn(x.print).has(w)) at.push(`${c.name} known ${k}${x.print ? '' : ' gone'}`);
      for (const l of await c.journal.list()) if (wordsIn(await c.journal.read(l.id)).has(w)) at.push(`${c.name} journal`);
    }
    if (at.join() !== where) console.log(did, '→', (where = at.join()) || 'nowhere', excused.has(w) ? '(let go)' : '');
  };

  const edit = (c: Computer) => {
    const r = random();
    if (process.env.SYNC_TRACE) console.log(`→ ${c.name} does ${r.toFixed(3)}`);
    const scene = pick(live(c, 'scenes'));
    if (r < 0.34 && scene) {
      // Writes on.
      c.write(scene.id, `${String(scene.text ?? '')}\n${word()} ${word()}`);
    } else if (r < 0.4 && scene) {
      // Rewrites a paragraph.
      const lines = String(scene.text ?? '').split('\n');
      lines[Math.floor(random() * lines.length)] = word();
      on(c, 'scenes', scene.id, () => c.write(scene.id, lines.join('\n')));
    } else if (r < 0.5) {
      const part = pick(live(c, 'parts'));
      if (part) c.put('scenes', { id: `s${++n}`, bookId: part.bookId, partId: part.id, title: word(), order: Math.floor(random() * 5), ...{ text: '', content: [], words: 0 } });
    } else if (r < 0.54) {
      const book = pick(live(c, 'books'));
      if (book) c.put('parts', { id: `p${++n}`, bookId: book.id, title: word(), order: Math.floor(random() * 5) });
    } else if (r < 0.56) c.put('books', { id: `b${++n}`, worldId: 'w1', title: word(), order: n });
    else if (r < 0.62 && scene) {
      const part = pick(live(c, 'parts').filter((p) => p.bookId === scene.bookId));
      c.patch('scenes', scene.id, { order: Math.floor(random() * 5), ...(part ? { partId: part.id } : {}) });
    } else if (r < 0.7) {
      // To the Trash: a scene, or a part or book with all that's in it.
      const what = pick(['scenes', 'scenes', 'scenes', 'parts', 'books', 'boards', 'entries'])!;
      const x = pick(live(c, what));
      if (x) {
        c.trash(what, x.id);
        if (what === 'parts' || what === 'books') for (const s of live(c, 'scenes')) if (s[what === 'parts' ? 'partId' : 'bookId'] === x.id) c.trash('scenes', s.id);
        if (what === 'books') for (const p of live(c, 'parts')) if (p.bookId === x.id) c.trash('parts', p.id);
      }
    } else if (r < 0.74) {
      const what = pick(['scenes', 'parts', 'books', 'boards', 'entries'])!;
      const x = pick(c.all(what).filter((y) => y.deletedAt));
      if (x) c.patch(what, x.id, { deletedAt: null });
      if (x && what === 'scenes') for (const [pc, pid] of [['parts', x.partId], ['books', x.bookId]] as const) if (c.get(pc, String(pid))?.deletedAt) c.patch(pc, String(pid), { deletedAt: null });
    } else if (r < 0.8) {
      // Delete Forever, out of the Trash.
      const gone = (what: string, x: { id: string }) => on(c, what, x.id, () => c.purge(what, x.id));
      for (const what of ['scenes', 'parts', 'books', 'boards', 'entries']) for (const x of c.all(what)) {
        if (!x.deletedAt || !chance(0.5)) continue;
        // (With what's in the Trash of it.)
        if (what === 'parts' || what === 'books') for (const y of c.all('scenes')) if (y.deletedAt && y[what === 'parts' ? 'partId' : 'bookId'] === x.id) gone('scenes', y);
        if (what === 'books') for (const y of c.all('parts')) if (y.deletedAt && y.bookId === x.id) gone('parts', y);
        gone(what, x);
      }
    } else if (r < 0.86) {
      const board = pick(live(c, 'boards'));
      if (board) c.patch('boards', board.id, { cards: [...(board.cards as object[]), { id: `c${++n}`, text: word(), x: n, y: 0, w: 1, h: 1, color: 0 }] });
      else c.put('boards', { id: `bd${++n}`, worldId: 'w1', name: word(), order: 0, cards: [], frames: [], lines: [] });
    } else if (r < 0.91) {
      const entry = pick(live(c, 'entries'));
      if (entry) c.patch('entries', entry.id, { about: `${String(entry.about)} ${word()}` });
      else c.put('entries', { id: `e${++n}`, worldId: 'w1', kind: 'lore', name: word(), about: '' });
    } else if (r < 0.95 && scene) c.put('comments', { id: `cm${++n}`, worldId: 'w1', sceneId: scene.id, text: word(), quote: '', resolved: false });
    else if (c.get('worlds', 'w1')) {
      const field = pick(['summary', 'genre', 'era'])!;
      c.patch('worlds', 'w1', { [field]: `${String(c.get('worlds', 'w1')![field] ?? '')} ${word()}`.trim() });
    }
  };

  /** It goes down: what was never on its disk is lost with it, as it always was. */
  const crash = (c: Computer) => {
    if (process.env.SYNC_TRACE) console.log(`→ ${c.name} goes down`);
    const had = wordsIn(c.window);
    c.restart();
    const has = wordsIn(c.window);
    for (const w of had) if (!has.has(w)) excused.add(w);
  };

  const sync = async (c: Computer, trouble: boolean) => {
    const bad = trouble && chance(0.15) ? pick(['read', 'journaled', 'in the window', 'on the disk', 'keep', 'kept'])! : null;
    let typed = trouble && chance(0.3);
    c.step = (at) => {
      if (at === bad && chance(0.6)) throw new Crash(at);
      // Somebody goes on writing while it works.
      if (at === 'journaled' && typed) {
        typed = false;
        edit(c);
      }
    };
    c.typing = new Set(trouble && chance(0.2) ? live(c, 'scenes').filter(() => chance(0.3)).map((s) => s.id) : []);
    try {
      await c.sync.run();
    } catch (e) {
      if (!(e instanceof Crash)) throw e;
      if (e.message !== 'offline' && e.message !== 'the answer was lost') crash(c);
    } finally {
      c.step = () => {};
      c.typing.clear();
    }
  };

  for (let i = 0; i < edits; i++) {
    time.pass(Math.floor(random() * 60_000));
    const c = pick(all)!;
    edit(c);
    await trace(`${i} ${c.name} edits`);
    if (chance(0.3)) c.save();
    if (chance(0.25)) {
      await sync(c, true);
      await trace(`${i} ${c.name} syncs`);
    }
    if (chance(0.04) && !offline.delete(c)) offline.add(c);
    if (chance(0.01)) crash(c);
    if (chance(0.02)) backups.set(c, JSON.stringify(c.window));
    if (chance(0.01)) {
      await c.sync.undoLast();
      await trace(`${i} ${c.name} undoes`);
    }
    if (chance(0.006)) {
      // Back to an old backup: what was only here, and never synced, they let go of.
      const had = wordsIn(c.window);
      const kept = wordsIn([backups.get(c), Object.values(c.sync.state.known).map((k) => k.print)]);
      c.window = JSON.parse(backups.get(c)!);
      for (const w of had) if (!kept.has(w)) excused.add(w);
      await trace(`${i} ${c.name} goes back to a backup`);
    }
  }

  // Everybody's back, and syncs until there's nothing left to do.
  calm = true;
  offline.clear();
  let quiet = 0;
  for (let i = 0; i < 20 && quiet < 2; i++) {
    let did = 0;
    for (const c of all) {
      time.pass(10);
      const r = await c.sync.run();
      did += r.taken + r.sent + r.waiting;
      await trace(`at the end ${c.name} syncs`);
    }
    quiet = did ? 0 : quiet + 1;
  }
  assert.ok(quiet >= 2, 'it settles');

  const shown = (c: Computer) => Object.fromEntries([...projectRecords(c.window, 'w1')].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, r]) => [k, canon(outward(k.split('/')[0]!, r, c.local, 'me'))]));
  const first = shown(all[0]!);
  for (const c of all.slice(1)) assert.deepEqual(shown(c), first, `${c.name} has what ${all[0]!.name} has`);

  // (Not one whose book never left the computer it was made on, and was deleted there: that's in no project.)
  const scenes = live(all[0]!, 'scenes').filter((s) => all.some((c) => c.sync.state.known[`books/${String(s.bookId)}`]));
  for (const s of scenes) assert.ok(all[0]!.get('books', String(s.bookId)) && all[0]!.get('parts', String(s.partId)), `scene ${s.id} (in ${String(s.partId)} of ${String(s.bookId)}) can be reached`);

  const journals: Set<string>[] = [];
  for (const c of all) for (const l of await c.journal.list()) journals.push(wordsIn(await c.journal.read(l.id)));
  const project = wordsIn(first);
  // (In the Trash, a scene can be there without its book.)
  const kept = new Set([...project, ...all.flatMap((c) => [...wordsIn(c.window)]), ...journals.flatMap((j) => [...j])]);
  const gone = [...written].filter((w) => !excused.has(w) && !kept.has(w));
  assert.deepEqual(gone, [], `every word is somewhere (not ${gone.join(', ')})`);
  return { words: written.size, inProject: [...written].filter((w) => !excused.has(w) && project.has(w)).length, excused: excused.size, revisions: all[0]!.all('revisions').length, records: Object.keys(first).length };
}

const one = process.env.SYNC_SEED ? Number(process.env.SYNC_SEED) : null;
const runs = Number(process.env.SYNC_RUNS ?? 24);
const from = Number(process.env.SYNC_FROM ?? 1000);

for (const computers of [2, 3]) {
  test(`${computers} computers, ${one ? `seed ${one}` : `${runs} times over`}: the same project everywhere, and no word lost`, async () => {
    let total = 0;
    for (const seed of one ? [one] : Array.from({ length: runs }, (_, i) => from + i)) {
      try {
        const r = await play(seed, 150, computers);
        total += r.words;
        if (one || process.env.SYNC_TALK) console.log(computers, seed, r);
      } catch (e) {
        throw new Error(`seed ${seed}, ${computers} computers: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
      }
    }
    assert.ok(total > 50, 'something was written');
  });
}

test('two computers that keep to their own paragraphs, cards and fields never lose a change, nor see a word of it', async () => {
  for (let seed = from; seed < from + runs; seed++) {
    const random = mulberry(seed);
    const time = new Time();
    const keys = newKeys();
    const server = new FakeProjectServer(7);
    const [a, b] = ['Laptop', 'Desktop'].map((name, i) => new Computer(name, server, 'w1', keys, time, i ? undefined : smallProject(), Math.floor((random() - 0.5) * 7_200_000))) as [Computer, Computer];
    a.write('s1', Array.from({ length: 6 }, (_, i) => `Paragraph ${i} of ${i * 13} lamps.`).join('\n'));
    a.patch('boards', 'bd1', { cards: [0, 1, 2, 3].map((i) => ({ id: `c${i}`, text: `Card ${i}`, x: i, y: 0, w: 1, h: 1, color: 0 })) });
    await a.sync.run();
    await b.sync.run();
    /** What each of a computer's own things was last made. */
    const want = new Map<string, string>();
    const look = (c: Computer) => {
      const cards = Object.fromEntries((c.get('boards', 'bd1')!.cards as { id: string; text: string }[]).map((x) => [x.id, x.text]));
      const e = c.get('entries', 'e1')!;
      const lines = String(c.get('scenes', 's1')!.text).split('\n');
      return { ...Object.fromEntries(lines.map((l, i) => [`p${i}`, l])), ...cards, name: e.name, about: e.about } as Record<string, string>;
    };
    for (let i = 0; i < 60; i++) {
      time.pass(Math.floor(random() * 20_000));
      const me = random() < 0.5 ? 0 : 1;
      const c = [a, b][me]!;
      const r = random();
      const n = Math.floor(random() * 3) * 2 + me;
      if (r < 0.4) {
        const lines = String(c.get('scenes', 's1')!.text).split('\n');
        want.set(`p${n}`, (lines[n] = `Paragraph ${n} of ${n * 13} lamps, take ${i}.`));
        c.write('s1', lines.join('\n'));
      } else if (r < 0.7) {
        const id = `c${n % 4}`;
        want.set(id, `Card ${n % 4}, take ${i}`);
        c.patch('boards', 'bd1', { cards: (c.get('boards', 'bd1')!.cards as { id: string }[]).map((x) => (x.id === id ? { ...x, text: want.get(id) } : x)) });
      } else {
        const field = me ? 'name' : 'about';
        want.set(field, `Take ${i}`);
        c.patch('entries', 'e1', { [field]: want.get(field) });
      }
      if (random() < 0.3) await c.sync.run();
    }
    for (let i = 0; i < 3; i++) for (const c of [a, b]) await c.sync.run();
    for (const c of [a, b]) {
      const got = look(c);
      for (const [k, v] of want) assert.equal(got[k], v, `seed ${seed}: ${k} on ${c.name}`);
      assert.deepEqual([c.all('revisions').length, c.all('boards').length, String(c.get('scenes', 's1')!.text).split('\n').length], [0, 1, 6], `seed ${seed}`);
    }
  }
});
