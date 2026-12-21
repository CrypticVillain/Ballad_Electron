/**
 * Play → doors and windows in walls, at a real table: the demo game's goblin
 * cave (dark, walled). The GM draws doors in a gap and on a wall and a window
 * on a wall (the Walls tool), opens and closes one by its icon, locks one and
 * makes one secret (right-click), turns on Walls Stop Players' Tokens, and
 * moves a token anywhere. Then as Morgan (Ilsa's player): the doors they can
 * see (not the secret one, in nothing on the page), opening and closing one
 * in reach, a locked one saying so, their token stopped by a closed door and
 * a secret one (a wall, to them), and through the door once it's open. And
 * what their window sends being held to that by the table (main/table.ts),
 * not just by the board.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { launch, newWindow, openWorldMenu, section, type Launched } from './app';
import { demoGame } from './demo-game';

/** The demo's squares, in map pixels. */
const SQUARE = 70;

describe('Doors and windows', () => {
  let t: Launched;
  let play: Page;
  const game = demoGame(() => t);
  const { of, until, switchTo } = game;
  const cave = () => of('playScenes').find((s) => s.name === 'The Goblin Cave');
  const ilsa = () => of('tokens').find((x) => x.sceneId === cave().id && x.refId === of('pcs').find((p) => p.name === 'Ilsa Marrow').id);
  const doors = () => (cave().walls ?? []).filter((w: any) => w.kind === 'door');
  before(async () => {
    t = await launch();
    await section(t.win, 'Play');
    await game.setUp();
  });
  after(() => t.close());

  /** Where a point of the cave's map (in squares) is on the screen: the map's own box, as the board shows it. */
  const at = async (c: number, r: number) => {
    const map = (await play.locator('[role="application"] > div > div').first().boundingBox())!;
    const k = map.width / cave().width;
    return { x: map.x + c * SQUARE * k, y: map.y + r * SQUARE * k };
  };
  /** Drags a token to the middle of a square. */
  const drag = async (id: string, c: number, r: number) => {
    const box = (await play.locator(`[data-token="${id}"]`).boundingBox())!;
    const to = await at(c + 0.5, r + 0.5);
    await play.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await play.mouse.down();
    await play.mouse.move(to.x, to.y, { steps: 8 });
    await play.mouse.up();
  };
  const click = async (c: number, r: number) => {
    const p = await at(c, r);
    await play.mouse.click(p.x, p.y);
  };

  test('the GM: doors in a gap and on a wall, a window, open and close, lock and secret; Table Settings; the GM’s token goes anywhere', async () => {
    await t.win.getByRole('button', { name: 'Open Play: Demo: The Goblin Road' }).click();
    play = await newWindow(t);
    play.setDefaultTimeout(15_000);
    const sidebar = play.getByRole('complementary', { name: 'Scenes' });
    await sidebar.getByRole('button', { name: 'The Goblin Cave', exact: true }).click();
    await sidebar.getByRole('button', { name: 'Show The Goblin Cave' }).click();
    await until('the cave shown', () => game.demo().tabletop.live?.sceneId === cave().id);
    const board = play.getByRole('application');
    await board.click({ position: { x: 5, y: 5 } });
    await play.keyboard.press('w');
    const tools = play.getByRole('toolbar', { name: 'Walls' });
    await tools.getByRole('button', { name: 'Draw Doors' }).click();
    // The passage between the chamber and the chief's room: a door at each end (in the gaps), one in its south wall.
    for (const [a, b] of [[[18, 7], [18, 9]], [[15, 7], [15, 9]], [[16, 9], [17, 9]]] as const) {
      await click(a[0], a[1]);
      await click(b[0], b[1]);
    }
    await until('three doors', () => doors().length === 3);
    assert.deepEqual(doors()[0].points, [{ x: 18 * SQUARE, y: 7 * SQUARE }, { x: 18 * SQUARE, y: 9 * SQUARE }]);
    // A window in the chamber's north wall, its ends put on the wall from just off it.
    await tools.getByRole('button', { name: 'Draw Windows' }).click();
    await click(10, 2.1);
    await click(11, 1.9);
    await until('a window', () => cave().walls.some((w: any) => w.kind === 'window'));
    assert.deepEqual(cave().walls.find((w: any) => w.kind === 'window').points, [{ x: 10 * SQUARE, y: 2 * SQUARE }, { x: 11 * SQUARE, y: 2 * SQUARE }]);
    assert.equal(cave().walls.filter((w: any) => !w.kind).length, 2, 'the walls themselves as they were');
    await play.locator('[data-window]').waitFor();

    // Its icon opens and closes a door; right-click locks one, makes one secret.
    const icon = (i: number) => play.locator('[data-door]').nth(i);
    await icon(0).click();
    await until('the door open', () => doors()[0].open === true);
    await icon(0).click();
    await until('closed again', () => !doors()[0].open);
    await icon(1).click({ button: 'right' });
    await play.getByRole('menuitem', { name: 'Lock' }).click();
    await until('locked', () => doors()[1].locked === true);
    await play.getByRole('button', { name: 'Door, locked' }).waitFor();
    await icon(2).click({ button: 'right' });
    await play.getByRole('menuitem', { name: 'Make Secret' }).click();
    await until('secret', () => doors()[2].secret === true);
    await play.getByRole('button', { name: 'Secret door, closed' }).waitFor();
    await play.keyboard.press('Escape');

    // Table Settings: players open doors (on by default); walls stopping their tokens is off till the GM turns it on.
    await play.getByRole('button', { name: 'Table Settings' }).click();
    const settings = play.getByRole('dialog', { name: /Table Settings/ });
    assert.equal(await settings.getByRole('switch', { name: 'Players Open And Close Doors' }).getAttribute('aria-checked'), 'true');
    const stop = settings.getByRole('switch', { name: 'Walls Stop Players’ Tokens' });
    assert.equal(await stop.getAttribute('aria-checked'), 'false');
    await stop.click();
    await until('walls stop players', () => game.demo().tabletop.table?.wallsStopTokens === true);
    await play.keyboard.press('Escape');

    // The GM moves anything anywhere: Ilsa through the closed door, and back into the passage, beside it.
    await drag(ilsa().id, 19, 8);
    await until('Ilsa past the closed door', () => ilsa().x === 19.5 * SQUARE);
    await drag(ilsa().id, 16, 8);
    await until('Ilsa in the passage', () => ilsa().x === 16.5 * SQUARE && ilsa().y === 8.5 * SQUARE);
    const log = (await game.of('gameLog')).map((e: any) => e.text);
    assert.ok(log.includes('Opens a door.') && log.includes('Locks a door.') && log.includes('Makes a door secret.'), log.join(' | '));
  });

  test('as Morgan: the doors they see, opening one, a locked one, stopped by a closed door and a secret one', async () => {
    await switchTo(/Morgan.*Plays Ilsa Marrow/);
    await openWorldMenu(t.win);
    await t.win.getByRole('group', { name: 'Section' }).getByRole('menuitem', { name: 'Play', exact: true }).hover();
    await t.win.locator('[data-slot="dropdown-menu-sub-content"]').getByRole('menuitem', { name: 'Play Demo: The Goblin Road' }).click();
    play = await newWindow(t);
    play.setDefaultTimeout(15_000);
    await play.getByRole('application').waitFor();
    await play.getByText('Playing Ilsa Marrow').waitFor();
    // Two doors; the secret one isn't on the page at all, and nothing says it's locked till they try it.
    await play.locator('[data-door]').nth(1).waitFor();
    assert.equal(await play.locator('[data-door]').count(), 2);
    assert.deepEqual(await play.locator('[data-door]').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label'))), ['Door, closed', 'Door, closed']);
    assert.equal(await play.locator('[aria-label*="ecret" i], [title*="ecret" i]').count(), 0);
    assert.equal(await play.locator('[data-window]').count(), 0, 'windows have no icon for a player');

    const door = play.locator('[data-door]').first();
    await door.click();
    await until('Morgan opened the door', () => doors()[0].open === true);
    await play.locator('[data-door="open"]').waitFor();
    await door.click();
    await until('and closed it', () => !doors()[0].open);
    await play.locator('[data-door]').nth(1).click();
    await play.getByText('It’s Locked').waitFor();
    assert.ok(doors()[1].locked && !doors()[1].open);

    // Walls stop their token: the closed door east, the secret door south (a wall, to them).
    const from = { x: ilsa().x, y: ilsa().y };
    await drag(ilsa().id, 18, 8);
    await play.getByText('A closed door is in the way').waitFor();
    await drag(ilsa().id, 16, 9);
    await play.getByText('A wall is in the way').waitFor();
    await t.saved();
    assert.deepEqual({ x: ilsa().x, y: ilsa().y }, from, 'Ilsa didn’t move');
    // Open, the door lets her through.
    await door.click();
    await until('open again', () => doors()[0].open === true);
    await drag(ilsa().id, 18, 8);
    await until('Ilsa through the open door', () => ilsa().x === 18.5 * SQUARE);

    // Their log: their own doing, nothing of the secret door.
    await play.getByRole('button', { name: 'Log', exact: true }).click();
    const theirLog = play.getByRole('complementary', { name: 'Game log' });
    await theirLog.locator('[data-event]').filter({ hasText: 'Opens a door.' }).first().waitFor();
    assert.doesNotMatch(await theirLog.innerText(), /secret/i);
  });

  test('the table holds a player’s window to it: a locked door, a scene’s name, unchanged whatever it sends', async () => {
    const scene = cave();
    const forced = { ...scene, name: 'Taken Over', walls: scene.walls.map((w: any) => (w.id === doors()[1].id || w.id === doors()[2].id ? { ...w, open: true, locked: undefined, secret: undefined } : w)) };
    await play.evaluate((record) => {
      const owner = new URLSearchParams(location.hash.split('?')[1] ?? '').get('owner')!;
      (window as any).api.table.send(owner, [{ collection: 'playScenes', id: record.id, record }]);
    }, forced);
    await play.waitForTimeout(500);
    assert.equal(cave().name, 'The Goblin Cave');
    assert.ok(doors()[1].locked && !doors()[1].open, 'still locked');
    assert.ok(doors()[2].secret && !doors()[2].open, 'still secret');
    // Their window is told: it shows the scene as it is.
    assert.equal(await play.getByText('Taken Over').count(), 0);
    assert.equal(await play.locator('[data-door]').count(), 2);
  });
});
