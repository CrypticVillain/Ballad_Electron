import '@/lib/test-env';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createEntry, createWorld, trashWorld, updateScene } from '@/lib/actions';
import { emptyVault, live } from '@/lib/model';
import { deletions, purgePlan } from '@/lib/trash';
import { useVault } from '@/stores/vault';
import { campaignContents, copyCampaign, everything as everythingCampaign } from '@/tabletop/copy/copy';
import { createSequel, everything, sequel, sequelContents } from '@/sequel/sequel';
import { createBoard } from './actions';
import { duplicate, erase, join, move, movingWith, newCard, newFrame, noHistory, rebase, redo, remapCards, remember, resize, undo } from './edit';
import { arrowhead, bounds, connect, fitView, lineShifts, toBoard, zoomAt } from './geometry';
import { emptyContent, type BoardContent } from './model';

const vault = () => useVault.getState().vault;
beforeEach(() => useVault.setState({ vault: emptyVault() }));

const box = (x: number, y: number, w = 100, h = 50) => ({ x, y, w, h });

test('zooming keeps the point under the pointer where it is, within the limits', () => {
  const view = { x: 10, y: 20, k: 1 };
  const at = { x: 300, y: 200 };
  const before = toBoard(view, at);
  const zoomed = zoomAt(view, 2, at);
  assert.equal(zoomed.k, 2);
  assert.deepEqual(toBoard(zoomed, at), before);
  assert.equal(zoomAt(view, 100, at).k, 4);
  assert.equal(zoomAt(view, 0.0001, at).k, 0.1);
});

test('fit: everything in the window, never larger than life; an empty board at its origin', () => {
  const boxes = [box(0, 0), box(900, 400)];
  assert.deepEqual(bounds(boxes), { x: 0, y: 0, w: 1000, h: 450 });
  const view = fitView(boxes, { width: 600, height: 400 });
  assert.ok(view.k < 1);
  const topLeft = { x: view.x, y: view.y };
  const bottomRight = { x: view.x + 1000 * view.k, y: view.y + 450 * view.k };
  assert.ok(topLeft.x >= 0 && topLeft.y >= 0 && bottomRight.x <= 600 && bottomRight.y <= 400);
  assert.equal(fitView([box(0, 0)], { width: 2000, height: 2000 }).k, 1);
  assert.deepEqual(fitView([], { width: 600, height: 400 }), { x: 48, y: 48, k: 1 });
});

test('a line runs edge to edge; none between overlapping cards; side by side when there are two', () => {
  const seg = connect(box(0, 0), box(300, 0))!;
  assert.deepEqual(seg.from, { x: 100, y: 25 });
  assert.deepEqual(seg.to, { x: 300, y: 25 });
  assert.deepEqual(seg.middle, { x: 200, y: 25 });
  const down = connect(box(0, 0), box(0, 200))!;
  assert.deepEqual([down.from, down.to], [{ x: 50, y: 50 }, { x: 50, y: 200 }]);
  assert.equal(connect(box(0, 0), box(50, 20)), null);
  const shifts = lineShifts([{ id: 'a', from: 'x', to: 'y' }, { id: 'b', from: 'y', to: 'x' }, { id: 'c', from: 'x', to: 'z' }]);
  assert.equal(shifts.get('c'), 0);
  // Both drawn to the same side: the one going back measures the other way.
  const [a, b] = [connect(box(0, 0), box(300, 0), shifts.get('a'))!, connect(box(300, 0), box(0, 0), shifts.get('b'))!];
  assert.notEqual(a.from.y, b.to.y);
  const [l, r] = arrowhead({ x: 0, y: 0 }, { x: 100, y: 0 });
  assert.ok(l.x < 100 && r.x < 100 && l.y === -r.y);
});

test('cards and frames: moved with what a frame holds, resized no smaller than usable, duplicated with their lines, erased with them', () => {
  const a = newCard({ x: 100, y: 100 }, { text: 'Ines lies' });
  const b = newCard({ x: 500, y: 100 });
  const c = newCard({ x: 2000, y: 2000 });
  const frame = newFrame({ x: 0, y: 0 }, [a, b]);
  assert.ok(frame.x < a.x && frame.y < a.y && frame.x + frame.w > b.x + b.w);
  let content: BoardContent = { cards: [a, b, c], frames: [frame], lines: [] };
  content = join(content, a.id, b.id)!.content;
  assert.equal(join(content, a.id, b.id), null, 'not twice the same way');
  assert.equal(join(content, a.id, a.id), null, 'not to itself');
  assert.equal(join(content, a.id, frame.id), null, 'cards only');
  content = join(content, b.id, c.id)!.content;

  const moving = movingWith(content, [frame.id]);
  assert.deepEqual([...moving].sort(), [frame.id, a.id, b.id].sort());
  const moved = move(content, moving, 10, -5);
  assert.equal(moved.cards[0]!.x, a.x + 10);
  assert.equal(moved.cards[2]!.x, c.x, 'what is outside stays');

  assert.equal(resize(content, new Set([a.id]), -1000, -1000).cards[0]!.w, 90);

  const copied = duplicate(content, new Set([a.id, b.id]));
  assert.equal(copied.ids.length, 2);
  assert.equal(copied.content.cards.length, 5);
  assert.equal(copied.content.lines.length, 3, 'the line between the two comes along; the one to c does not');
  assert.equal(copied.content.cards[3]!.text, 'Ines lies');

  const erased = erase(content, new Set([b.id]));
  assert.deepEqual(erased.lines, [], 'b’s lines go with it');
  assert.equal(erased.frames.length, 1);
});

test('undo and redo; typing on one card is one step', () => {
  const one = emptyContent();
  const two = { ...one, cards: [newCard({ x: 0, y: 0 })] };
  const three = { ...two, cards: [{ ...two.cards[0]!, text: 'a' }] };
  const four = { ...two, cards: [{ ...two.cards[0]!, text: 'ab' }] };
  let h = remember(noHistory(), one);
  h = remember(h, two, 'text:1');
  h = remember(h, three, 'text:1');
  assert.equal(h.past.length, 2);
  const back = undo(h, four)!;
  assert.deepEqual(back.content, two);
  const again = undo(back.history, back.content)!;
  assert.deepEqual(again.content, one);
  assert.equal(undo(again.history, again.content), null);
  const forward = redo(again.history, again.content)!;
  assert.deepEqual(forward.content, two);
  assert.deepEqual(redo(forward.history, forward.content)!.content, four);
});

test('copying: linked cards point at the copies; one left behind becomes its name in words', () => {
  const a = newCard({ x: 0, y: 0 }, { ref: { kind: 'entry', id: 'e1' } });
  const b = newCard({ x: 0, y: 0 }, { ref: { kind: 'scene', id: 's1' }, text: 'the turn' });
  const out = remapCards({ cards: [a, b], frames: [], lines: [] }, new Map([['e1', 'E1']]), () => 'The Lighthouse');
  assert.deepEqual(out.cards[0]!.ref, { kind: 'entry', id: 'E1' });
  assert.equal(out.cards[1]!.ref, null);
  assert.equal(out.cards[1]!.text, 'The Lighthouse\nthe turn');
});

test('Copy World and Create A Sequel take boards (not for a sequel), pointed at the copies', () => {
  const { world, scene } = createWorld({ name: 'Glass', section: 'writing' });
  updateScene(scene.id, { title: 'The Lighthouse' });
  const mara = createEntry(world.id, 'character', { name: 'Mara' });
  const board = createBoard(world.id, { name: 'Plot', cards: [newCard({ x: 0, y: 0 }, { ref: { kind: 'entry', id: mara.id } }), newCard({ x: 0, y: 200 }, { ref: { kind: 'scene', id: scene.id } })] });
  const contents = sequelContents(vault(), world.id);
  assert.deepEqual(contents.items.boards!.map((b) => b.name), ['Plot']);
  assert.deepEqual(sequel(contents, 'II').pick.boards, []);
  const { vault: out, world: made } = createSequel(vault(), world.id, everything(contents, 'Copy'));
  const [copy] = live(out.boards).filter((b) => b.worldId === made.id);
  assert.ok(copy && copy.id !== board.id);
  const newMara = live(out.entries).find((e) => e.worldId === made.id && e.name === 'Mara')!;
  const newScene = live(out.scenes).find((s) => s.title === 'The Lighthouse' && s.id !== scene.id)!;
  assert.deepEqual(copy.cards.map((c) => c.ref?.id), [newMara.id, newScene.id]);
  // Only the people: the scene's card keeps its name in words.
  const peopleOnly = createSequel(vault(), world.id, { ...everything(contents, 'People'), pick: { ...everything(contents, '').pick, manuscript: [] } });
  const [people] = live(peopleOnly.vault.boards).filter((b) => b.worldId === peopleOnly.world.id);
  assert.equal(people!.cards[1]!.ref, null);
  assert.equal(people!.cards[1]!.text, 'The Lighthouse');
});

test('Copy Campaign takes the GM’s boards, pointed at the copied sessions; the Trash names a deleted board and a world takes its boards with it', () => {
  const { world, scene } = createWorld({ name: 'Lantern', section: 'tabletop' });
  createBoard(world.id, { name: 'Suspects', cards: [newCard({ x: 0, y: 0 }, { ref: { kind: 'scene', id: scene.id } })] });
  const contents = campaignContents(vault(), world.id);
  assert.equal(contents.boards.length, 1);
  const { vault: out, world: made } = copyCampaign(vault(), world.id, everythingCampaign(contents, 'Lantern II'));
  const [copy] = live(out.boards).filter((b) => b.worldId === made.id);
  const session = live(out.scenes).find((s) => s.id === copy!.cards[0]!.ref?.id);
  assert.ok(session && session.id !== scene.id, 'the copied session');
  assert.equal(out.books[session.bookId]!.worldId, made.id);

  const plot = createBoard(world.id, { name: 'Plot' });
  useVault.getState().remove('boards', plot.id);
  assert.equal(deletions(vault())[0]!.lead.noun, 'Board');
  trashWorld(world.id);
  const gone = deletions(vault()).find((d) => d.lead.collection === 'worlds')!;
  assert.ok(purgePlan(vault(), gone).some((r) => r.collection === 'boards'));
});

test('Undo after a card came from another computer takes back only what was done here; Redo does it again', () => {
  const [a, mine, theirs] = [newCard({ x: 0, y: 0 }, { text: 'a' }), newCard({ x: 300, y: 0 }, { text: 'mine' }), newCard({ x: 0, y: 300 }, { text: 'theirs' })];
  const first: BoardContent = { ...emptyContent(), cards: [a] };
  const second: BoardContent = { ...first, cards: [a, mine] };
  const came: BoardContent = { ...first, cards: [{ ...a, color: 2 }, mine, theirs] };
  const back = undo(rebase(remember(noHistory(), first), second, came), came)!;
  assert.deepEqual(back.content.cards.map((c) => [c.text, c.color]), [['a', 2], ['theirs', 0]]);
  assert.deepEqual(redo(back.history, back.content)!.content, came);
});
