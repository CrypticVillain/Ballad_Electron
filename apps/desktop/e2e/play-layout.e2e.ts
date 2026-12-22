/**
 * Play's window at every size (play/window/dock.ts): from about 1024×700 up,
 * for the GM and for a player, with what can be open beside the board (the
 * GM's side panel, the Sheet, the Chat, the Log, the Dice docked) and with
 * the Library or a handout in the board's place. Whatever's open, every key
 * control is in the window and nothing is over it (the point at its middle
 * is its own): the chat's input and Send, the turn order's Next (the GM's)
 * and End Turn (the player's, on their turn), each of the board's tools, the
 * header's buttons and the rail of folded panels. The panels never overlap.
 * A panel folded for want of room comes back from the rail; the Scenes
 * sidebar folds to a rail with its scenes in a flyout. What each person had
 * open comes back when Play opens again.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { launch, newWindow, openWorldMenu, section, type Launched } from './app';
import { demoGame } from './demo-game';

const SIZES: [number, number][] = [
  [1024, 700],
  [1280, 800],
  [1360, 860],
  [1920, 1080],
];

describe('Play’s window: every control in reach at every size', () => {
  let t: Launched;
  let play: Page;
  const game = demoGame(() => t);
  const { of, until, demo } = game;
  const road = () => of('playScenes').find((s) => s.name === 'The Goblin Road');

  before(async () => {
    t = await launch();
    await section(t.win, 'Play');
    await game.setUp();
    // A fight on the road, on Ilsa's turn (Morgan plays her): the GM's Next, and her player's End Turn.
    const owner = game.registry().activeId;
    const scene = road();
    const ilsa = of('pcs').find((p) => p.name === 'Ilsa Marrow');
    const tokens = of('tokens').filter((x) => x.sceneId === scene.id && !x.hidden);
    const first = tokens.find((x) => x.refId === ilsa.id);
    const entries = [first, ...tokens.filter((x) => x !== first).slice(0, 5)].map((x, i) => ({ tokenId: x.id, initiative: 30 - i }));
    await t.win.evaluate(({ owner, changes }) => (window as any).api.table.send(owner, changes), { owner, changes: [{ collection: 'playScenes', id: scene.id, record: { ...scene, combat: { round: 1, turn: 0, entries } } }] });
    await until('the fight', () => road().combat?.entries.length === 6);
    await t.saved();
  });
  after(() => t.close());

  const resize = async (width: number, height: number) => {
    await t.app.evaluate(
      ({ BrowserWindow }, size) => {
        const win = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Ballad · Play');
        win?.setSize(size.width, size.height);
      },
      { width, height },
    );
    // (The display may hold it smaller: the checks go by the window as it is.)
    await play.waitForTimeout(400);
  };
  const pressed = (name: string) => play.getByRole('button', { name, exact: true }).first();
  /** A header button on or off (one folded for want of room counts as on: what's open is what's asked). */
  const set = async (name: string, on: boolean) => {
    const button = pressed(name);
    if (!(await button.count())) return;
    if ((await button.getAttribute('aria-pressed')) !== String(on)) await button.click();
  };
  const docked = () => play.locator('aside[aria-label="Dice"], [data-folded="dice"]');
  const dice = async (on: boolean) => {
    if ((await docked().count()) > 0 === on) return;
    await pressed('Dice').click();
    if (on && !(await docked().count())) await play.getByRole('button', { name: 'Pin dice', exact: true }).click();
    if (!on && (await docked().count())) await pressed('Dice').click();
    await (on ? docked().first().waitFor() : docked().first().waitFor({ state: 'detached' }));
    // (The tray that popped out before it was pinned: gone, its shade too.)
    await play.locator('[data-slot="sheet-overlay"]').waitFor({ state: 'detached' });
  };

  /**
   * What's out of reach: each control matched (and visible) out of the window, or under something else
   * at its middle; and panels that overlap. (A disabled control counts as there: only covered isn't.)
   */
  const unreachable = async (must: string[]) => {
    // (The test's own build names its functions with a helper the page doesn't have.)
    await play.evaluate('globalThis.__name ??= (f) => f');
    return play.evaluate((must) => {
      (document.activeElement as HTMLElement | null)?.blur();
      const style = document.createElement('style');
      style.textContent = '*:disabled { pointer-events: auto !important; }';
      document.head.append(style);
      const out: string[] = [];
      const check = (what: string, el: Element) => {
        const r = el.getBoundingClientRect();
        if (getComputedStyle(el).visibility === 'hidden') return;
        const name = `${what} “${el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 24)}”`;
        if (!r.width || !r.height) return void out.push(`${name}: no size`);
        if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) return void out.push(`${name}: out of the window (${Math.round(r.left)}, ${Math.round(r.top)} to ${Math.round(r.right)}, ${Math.round(r.bottom)} in ${innerWidth}×${innerHeight})`);
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!top || !(top === el || el.contains(top))) out.push(`${name}: under ${top?.tagName.toLowerCase()} ${top?.getAttribute('aria-label') ?? ''}`.trim());
      };
      const all = (selector: string) => [...document.querySelectorAll(selector)];
      for (const selector of must) if (!all(selector).length) out.push(`${selector}: not there`);
      for (const el of all('aside[aria-label="Chat"] input[aria-label="Message"], aside[aria-label="Chat"] button[aria-label="Send"]')) check('the chat’s', el);
      for (const el of all('section[aria-label="Turn order"] header button')) check('the turn order’s', el);
      for (const el of all('[data-toolbar] button')) check('the board’s', el);
      for (const el of document.querySelector('header')?.querySelectorAll('button, input') ?? []) check('the header’s', el);
      for (const el of all('nav[aria-label="Folded panels"] button')) check('the rail’s', el);
      for (const el of all('[role="toolbar"][aria-label="Macros"] button')) check('the hotbar’s', el);
      // Side by side, never over each other.
      const panes = all('aside[aria-label], nav[aria-label="Folded panels"]').map((el) => ({ name: el.getAttribute('aria-label'), r: el.getBoundingClientRect() }));
      for (const [i, a] of panes.entries()) {
        if (a.r.right > innerWidth + 0.5) out.push(`the ${a.name} panel runs out of the window`);
        for (const b of panes.slice(i + 1)) if (a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) out.push(`the ${a.name} and ${b.name} panels overlap`);
      }
      style.remove();
      return out;
    }, must);
  };

  const expect = async (who: string, combo: string, size: [number, number], must: string[]) => {
    await play.mouse.move(2, 2);
    await play.waitForTimeout(150);
    const bad = await unreachable(must);
    assert.deepEqual(bad, [], `${who}, ${size.join('×')}, ${combo}`);
  };

  test('the GM: every panel open or not, the Library and a handout in the board’s place, at every size; Next clicks', async () => {
    await t.win.getByRole('button', { name: 'Open Play: Demo: The Goblin Road' }).click();
    play = await newWindow(t);
    play.setDefaultTimeout(15_000);
    await play.getByRole('application').waitFor();
    const order = '[aria-label="Turn order"] button';
    const chat = 'aside[aria-label="Chat"] input[aria-label="Message"]';
    const scenesButton = async () => {
      const show = play.getByRole('button', { name: 'Show The Scenes' });
      if (await show.count()) await show.click();
    };
    for (const size of SIZES) {
      await resize(...size);
      for (const [combo, open, docked] of [
        ['the side panel', { Sheet: false, Chat: false, Log: false, 'Scene Settings': true }, false],
        ['the side panel, the Sheet and the Chat', { Sheet: true, Chat: true, Log: false, 'Scene Settings': true }, false],
        ['everything', { Sheet: true, Chat: true, Log: true, 'Scene Settings': true }, false],
        ['everything and the Dice docked', { Sheet: true, Chat: true, Log: true, 'Scene Settings': true }, true],
      ] as const) {
        for (const [name, on] of Object.entries(open)) await set(name, on);
        await dice(docked);
        await expect('the GM', combo, size, open.Chat ? [order, chat] : [order]);
      }
      // The Library in the board's place, everything open (its button in the Scenes sidebar, or on its rail).
      await play.getByRole('button', { name: 'Library', exact: true }).first().click();
      await expect('the GM', 'the Library and everything', size, [chat]);
      // A handout in the board's place.
      await scenesButton();
      await play.getByRole('button', { name: /Tobin’s Notice/ }).first().click();
      await play.getByRole('main', { name: /^Handout:/ }).waitFor();
      await expect('the GM', 'a handout and everything', size, [chat]);
      await scenesButton();
      await play.getByRole('button', { name: /^The Goblin Road/ }).first().click();
      await play.getByRole('application').waitFor();
      await dice(false);
    }
    // Next, clicked as anyone would, beside the sheet, the chat and the token panel.
    await resize(1360, 860);
    await set('Sheet', true);
    await set('Chat', true);
    await set('Scene Settings', true);
    const before = road().combat.turn;
    await play.getByRole('region', { name: 'Turn order' }).getByRole('button', { name: 'Next' }).click();
    await until('the next turn', () => road().combat.turn !== before);
    await play.getByRole('region', { name: 'Turn order' }).getByRole('button', { name: 'Previous turn' }).click();
    await until('back to Ilsa', () => road().combat.turn === before);
  });

  test('a panel folded for want of room comes back from the rail; the Scenes flyout; Esc puts it away', async () => {
    await resize(1024, 700);
    await set('Sheet', true);
    await set('Chat', true);
    await set('Log', true);
    const rail = play.getByRole('navigation', { name: 'Folded panels' });
    await rail.waitFor();
    // The chat stays (its input always there); the Sheet, folded, comes back at a click, another folding instead.
    await play.getByRole('complementary', { name: 'Chat' }).waitFor();
    const sheetBack = rail.getByRole('button', { name: 'Show The Sheet' });
    if (await sheetBack.count()) await sheetBack.click();
    await play.getByRole('complementary', { name: 'Sheet' }).waitFor();
    await play.getByRole('complementary', { name: 'Chat' }).waitFor();
    // The header's Log, open but folded: brings it back rather than closing it.
    if (await rail.getByRole('button', { name: 'Show The Log' }).count()) {
      await pressed('Log').click();
      await play.getByRole('complementary', { name: 'Game log' }).waitFor();
      assert.equal(await pressed('Log').getAttribute('aria-pressed'), 'true');
    }
    // The Scenes sidebar is a rail: its flyout opens over the board, and a scene picked there opens it.
    const show = play.getByRole('button', { name: 'Show The Scenes' });
    await show.click();
    const flyout = play.getByRole('dialog', { name: 'Scenes' });
    await flyout.getByRole('button', { name: /^The Goblin Cave/ }).click();
    await flyout.waitFor({ state: 'detached' });
    await play.getByText('Demo: The Goblin Road · The Goblin Cave').waitFor();
    await show.click();
    await flyout.waitFor();
    await play.keyboard.press('Escape');
    await flyout.waitFor({ state: 'detached' });
    await show.click();
    await flyout.getByRole('button', { name: /^The Goblin Road/ }).click();
    await play.getByRole('application').waitFor();
    // Wide again, the sidebar's back.
    await resize(1920, 1080);
    await play.getByRole('complementary', { name: 'Scenes' }).getByRole('button', { name: 'New Scene' }).waitFor();
  });

  test('a player (Morgan, on Ilsa’s turn): every panel and a handout, at every size; End Turn in reach; what they had open comes back', async () => {
    await game.switchTo(/Morgan.*Plays Ilsa Marrow/);
    await openWorldMenu(t.win);
    await t.win.getByRole('group', { name: 'Section' }).getByRole('menuitem', { name: 'Play', exact: true }).hover();
    await t.win.locator('[data-slot="dropdown-menu-sub-content"]').getByRole('menuitem', { name: 'Play Demo: The Goblin Road' }).click();
    play = await newWindow(t, play);
    play.setDefaultTimeout(15_000);
    await play.getByRole('application').waitFor();
    await play.getByText('Playing Ilsa Marrow').waitFor();
    const endTurn = '[aria-label="Turn order"] button';
    const chat = 'aside[aria-label="Chat"] input[aria-label="Message"]';
    for (const size of SIZES) {
      await resize(...size);
      for (const [combo, open, docked] of [
        ['nothing open', { Sheet: false, Chat: false, Log: false }, false],
        ['the Sheet and the Chat', { Sheet: true, Chat: true, Log: false }, false],
        ['everything', { Sheet: true, Chat: true, Log: true }, false],
        ['everything and the Dice docked', { Sheet: true, Chat: true, Log: true }, true],
      ] as const) {
        for (const [name, on] of Object.entries(open)) await set(name, on);
        await dice(docked);
        await expect('Morgan', combo, size, open.Chat ? [endTurn, chat] : [endTurn]);
        assert.equal(await play.getByRole('region', { name: 'Turn order' }).getByRole('button', { name: 'End Turn' }).count(), 1, 'End Turn is there');
      }
      await play.getByRole('navigation', { name: 'Handouts' }).getByRole('button', { name: /Tobin’s Notice/ }).click();
      await expect('Morgan', 'a handout and everything', size, [chat]);
      await play.getByRole('navigation', { name: 'Handouts' }).getByRole('button', { name: 'The Scene' }).click();
      await dice(false);
    }
    // End Turn, clicked as she would.
    await play.getByRole('region', { name: 'Turn order' }).getByRole('button', { name: 'End Turn' }).click({ trial: true });
    // Play again: the Sheet, the Chat and the Log she had open are open.
    await set('Log', false);
    await play.close();
    await t.win.waitForTimeout(300);
    await openWorldMenu(t.win);
    await t.win.getByRole('group', { name: 'Section' }).getByRole('menuitem', { name: 'Play', exact: true }).hover();
    await t.win.locator('[data-slot="dropdown-menu-sub-content"]').getByRole('menuitem', { name: 'Play Demo: The Goblin Road' }).click();
    play = await newWindow(t, play);
    await play.getByRole('application').waitFor();
    await play.getByRole('complementary', { name: 'Chat' }).waitFor();
    assert.equal(await pressed('Sheet').getAttribute('aria-pressed'), 'true');
    assert.equal(await pressed('Chat').getAttribute('aria-pressed'), 'true');
    assert.equal(await pressed('Log').getAttribute('aria-pressed'), 'false');
    assert.ok(demo(), 'the campaign is there');
  });
});
