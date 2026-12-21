/**
 * Boards: a plotting board made and named; cards typed, linked to an entry
 * (its live name, and Open), joined, dragged, framed, duplicated, deleted,
 * undone and redone, by mouse and by keyboard; Tabletop's are the GM's alone.
 * The first run's samples.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { go, launch, live, rail, role, section, type Launched } from './app';

describe('boards', () => {
  let t: Launched;
  before(async () => {
    t = await launch();
    await section(t.win, 'Writing');
  });
  after(() => t.close());

  const main = () => t.win.locator('main');
  const board = () => live<any>(t.vault().boards)[0];
  const cards = () => main().locator('[aria-roledescription="card"]');
  const card = (name: string | RegExp) => main().getByRole('group', { name, exact: typeof name === 'string' });
  /** A press on a card, by its place on the screen (Shift held for more). */
  const pick = async (name: string, shift = false) => {
    const box = (await card(name).boundingBox())!;
    if (shift) await t.win.keyboard.down('Shift');
    await t.win.mouse.click(box.x + box.width / 2, box.y + 10);
    if (shift) await t.win.keyboard.up('Shift');
  };

  test('a new board, named', async () => {
    await rail(t.win, 'Boards');
    await main().getByRole('button', { name: 'New Board' }).click();
    await main().getByRole('textbox', { name: 'Board name' }).fill('The Plot');
    await t.saved();
    assert.equal(board().name, 'The Plot');
    assert.equal(board().worldId, live<any>(t.vault().worlds).find((w) => w.section === 'writing').id);
  });

  test('cards typed: Add Card, then N from the keyboard', async () => {
    await main().getByRole('button', { name: 'Add Card' }).click();
    await t.win.keyboard.type('Ines lies to Tomas');
    await t.win.keyboard.press('Escape');
    await card('Ines lies to Tomas').waitFor();
    await t.win.keyboard.press('n');
    await t.win.keyboard.type('The lighthouse goes dark');
    await t.win.keyboard.press('Escape');
    await t.saved();
    assert.deepEqual(board().cards.map((c: any) => c.text), ['Ines lies to Tomas', 'The lighthouse goes dark']);
  });

  test('a linked card shows its entry’s name as it is now, and opens it', async () => {
    const entry = live<any>(t.vault().entries).find((e) => e.kind === 'character' && e.worldId === board().worldId);
    await main().getByRole('button', { name: 'Add Linked Card' }).click();
    const dialog = t.win.getByRole('dialog', { name: 'Add Linked Card' });
    await dialog.getByRole('combobox').fill(entry.name);
    await dialog.getByRole('option', { name: new RegExp(entry.name) }).first().click();
    await t.saved();
    assert.deepEqual(board().cards[2].ref, { kind: 'entry', id: entry.id });
    await go(t.win, `/bible/character/${entry.id}`);
    await main().getByRole('textbox', { name: 'Name', exact: true }).fill('Ines Varr');
    await t.saved();
    await go(t.win, `/boards/${board().id}`);
    await card(/^Ines Varr,/).waitFor();
    await card(/^Ines Varr,/).getByRole('button', { name: 'Open Ines Varr' }).click();
    await t.win.waitForFunction((id) => location.hash.includes(`/bible/character/${id}`), entry.id);
    await t.win.goBack();
    await card(/^Ines Varr,/).waitFor();
  });

  test('two cards joined (pick, Shift-pick, C), the line labeled', async () => {
    await pick('Ines lies to Tomas');
    await pick('The lighthouse goes dark', true);
    await t.win.keyboard.press('c');
    await t.saved();
    const [a, b] = board().cards;
    assert.deepEqual(board().lines.map((l: any) => [l.from, l.to, l.arrow]), [[a.id, b.id, 'end']]);
    await main().getByRole('textbox', { name: 'Line label' }).fill('causes');
    await t.saved();
    assert.equal(board().lines[0].label, 'causes');
    await main().getByRole('group', { name: /to The lighthouse goes dark: causes$/ }).waitFor();
  });

  test('a card dragged, nudged and resized from the keyboard', async () => {
    const before = board().cards[0];
    const box = (await card('Ines lies to Tomas').boundingBox())!;
    await t.win.mouse.move(box.x + 20, box.y + 12);
    await t.win.mouse.down();
    await t.win.mouse.move(box.x + 80, box.y + 62, { steps: 5 });
    await t.win.mouse.up();
    await t.saved();
    const moved = board().cards[0];
    assert.ok(moved.x > before.x && moved.y > before.y, 'dragged down and right');
    await card('Ines lies to Tomas').focus();
    await t.win.keyboard.press('ArrowRight');
    await t.win.keyboard.press('Control+ArrowDown');
    await t.saved();
    assert.equal(board().cards[0].x, moved.x + 10);
    assert.equal(board().cards[0].h, moved.h + 10);
  });

  test('duplicate, delete, undo and redo', async () => {
    const count = () => board().cards.length;
    await card('Ines lies to Tomas').focus();
    await t.win.keyboard.press('d');
    await t.saved();
    assert.equal(count(), 4);
    await t.win.keyboard.press('Delete');
    await t.saved();
    assert.equal(count(), 3);
    await t.win.keyboard.press('Control+z');
    await t.saved();
    assert.equal(count(), 4);
    await main().getByRole('button', { name: 'Redo' }).click();
    await t.saved();
    assert.equal(count(), 3);
    assert.equal(await cards().count(), 3);
  });

  test('a frame around the picked cards, labeled; dragging it brings them along', async () => {
    await pick('Ines lies to Tomas');
    await pick('The lighthouse goes dark', true);
    await t.win.keyboard.press('f');
    await t.win.keyboard.type('Act One');
    await t.win.keyboard.press('Enter');
    await t.saved();
    const frame = board().frames[0];
    assert.equal(frame.label, 'Act One');
    const inside = board().cards.slice(0, 2).map((c: any) => c.x);
    const label = (await main().getByRole('group', { name: 'Act One' }).boundingBox())!;
    await t.win.mouse.move(label.x + 10, label.y + 10);
    await t.win.mouse.down();
    await t.win.mouse.move(label.x + 70, label.y + 10, { steps: 5 });
    await t.win.mouse.up();
    await t.saved();
    assert.ok(board().frames[0].x > frame.x);
    assert.deepEqual(board().cards.slice(0, 2).map((c: any) => c.x - board().frames[0].x + frame.x), inside);
    await main().getByRole('button', { name: 'Fit the board' }).click();
  });

  test('Filmmaking has boards too; in Tabletop, the GM does and a player doesn’t', async () => {
    await section(t.win, 'Filmmaking');
    await t.win.locator('nav[aria-label="Modules"] [aria-label="Boards"]').waitFor();
    await section(t.win, 'Tabletop');
    await role(t.win, 'gm');
    await rail(t.win, 'Boards');
    await main().getByRole('button', { name: 'New Board' }).click();
    await t.saved();
    assert.equal(live<any>(t.vault().boards).length, 2);
    await role(t.win, 'player');
    assert.equal(await t.win.locator('nav[aria-label="Modules"] [aria-label="Boards"]').count(), 0);
    await go(t.win, '/boards');
    await t.win.waitForFunction(() => !location.hash.includes('/boards'));
    await role(t.win, 'gm');
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
