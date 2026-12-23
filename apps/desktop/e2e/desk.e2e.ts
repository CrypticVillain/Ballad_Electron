/**
 * The writing desk: two scenes side by side (each saved; the same scene never
 * open twice; swapped; an entry to read beside the text; remembered after a
 * restart), Find and Replace in a scene and across the book (what's typed is
 * saved first, today's words don't change, one Undo), and right-clicking
 * text (Chromium asks for the spelling menu in the text, never where the
 * app has its own menu, and a test's run never pops one up). Writing's
 * sample, then a script and a session.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { day, launch, live, rail, relaunch, section, type Launched } from './app';

describe('the writing desk', () => {
  let t: Launched;
  before(async () => {
    t = await launch();
    await section(t.win, 'Writing');
    await rail(t.win, 'Manuscript');
  });
  after(() => t.close());

  const aside = () => t.win.locator('aside').first();
  const scene = (title: string) => live<any>(t.vault().scenes).find((s) => s.title === title);
  const mainPane = () => t.win.locator('main [data-writing-pane]').first();
  const side = () => t.win.getByRole('region', { name: 'Side By Side' });
  const open = async (title: RegExp) => {
    await aside().getByRole('link', { name: title }).click();
    await mainPane().locator('[contenteditable="true"]').first().waitFor();
  };
  /** Types at the end of a pane's text. */
  const typeAtEnd = async (pane: ReturnType<typeof mainPane>, text: string) => {
    const last = pane.locator('[contenteditable="true"] p').last();
    const box = (await last.boundingBox())!;
    await last.click({ position: { x: box.width - 2, y: box.height - 4 } });
    await t.win.keyboard.press('End');
    await t.win.keyboard.type(text);
  };
  const today = () => t.vault().days[day()]?.words ?? 0;
  const count = (text: string, word: string) => text.match(new RegExp(`\\b${word}\\b`, 'gi'))?.length ?? 0;
  /** A scene's text without its mentions' names (Find doesn't search them). */
  const typed = (s: any) => s.content.map((b: any) => (b.content ?? []).filter((i: any) => i.type === 'text').map((i: any) => i.text).join('')).join('\n');
  /** The book's scenes (the sample's other sections have scenes too). */
  const inBook = () => {
    const bookId = scene('The Lamplighter’s Debt').bookId;
    return live<any>(t.vault().scenes).filter((s) => s.bookId === bookId);
  };

  test('Ctrl+\\ opens a second pane; a scene picked there is written in and saved like the first', async () => {
    await open(/^1 · Low Tide/);
    await t.win.keyboard.press('Control+Backslash');
    await side().waitFor();
    await side().getByRole('button', { name: 'Show Beside' }).click();
    await t.win.getByPlaceholder('Find a scene, entry or note…').fill('Glassworks Gate');
    await t.win.getByRole('option', { name: 'The Glassworks Gate' }).click();
    await side().getByRole('textbox', { name: 'Scene title' }).waitFor();
    assert.equal(await side().getByRole('textbox', { name: 'Scene title' }).inputValue(), 'The Glassworks Gate');
    await typeAtEnd(side(), ' The kilns ticked as they cooled.');
    await typeAtEnd(mainPane(), ' Gulls on the causeway.');
    await t.saved();
    assert.match(scene('The Glassworks Gate').text, /The kilns ticked as they cooled\.$/);
    assert.match(scene('Low Tide').text, /Gulls on the causeway\.$/);
  });

  test('Ctrl+Shift+\\ swaps them; opening the side’s scene from the binder never opens it twice', async () => {
    await t.win.keyboard.press('Control+Shift+Backslash');
    await t.win.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('main [data-writing-pane] textarea')?.value === 'The Glassworks Gate');
    assert.equal(await side().getByRole('textbox', { name: 'Scene title' }).inputValue(), 'Low Tide');
    await aside().getByRole('link', { name: /Low Tide/ }).click();
    await t.win.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('main [data-writing-pane] textarea')?.value === 'Low Tide');
    await side().getByRole('textbox', { name: 'Scene title' }).waitFor();
    assert.equal(await side().getByRole('textbox', { name: 'Scene title' }).inputValue(), 'The Glassworks Gate');
    assert.equal(await t.win.locator('main textarea[aria-label="Scene title"]').count(), 2);
  });

  test('an entry beside the text, remembered after a restart', async () => {
    await side().getByRole('button', { name: 'Show Beside' }).click();
    await t.win.getByPlaceholder('Find a scene, entry or note…').fill('Corin');
    await t.win.getByRole('option', { name: 'Corin Hale' }).click();
    await side().getByRole('heading', { name: 'Corin Hale' }).waitFor();
    t = await relaunch(t);
    await section(t.win, 'Writing');
    await rail(t.win, 'Manuscript');
    await side().getByRole('heading', { name: 'Corin Hale' }).waitFor();
    await side().getByRole('button', { name: 'Close Side By Side' }).click();
    await side().waitFor({ state: 'detached' });
  });

  test('Ctrl+F finds in the scene, marks the matches, steps through them', async () => {
    await open(/^3 · The Lamplighter’s Debt/);
    // The caret at the start: Find starts from the first match.
    await mainPane().locator('[contenteditable="true"] p').first().click({ position: { x: 2, y: 4 } });
    await t.win.keyboard.press('Control+Home');
    await t.win.keyboard.press('Control+f');
    const find = t.win.getByRole('textbox', { name: 'Find' });
    await find.fill('the');
    const status = t.win.getByRole('search', { name: 'Find And Replace' }).locator('[aria-live]');
    const total = typed(scene('The Lamplighter’s Debt')).match(/the/gi).length;
    await t.win.waitForFunction((n) => document.querySelector('[role="search"] [aria-live]')?.textContent === `1 of ${n}`, total);
    assert.equal(await t.win.evaluate(() => (CSS.highlights.get('ballad-find')?.size ?? 0) + (CSS.highlights.get('ballad-find-current')?.size ?? 0)), total);
    await find.press('Enter');
    assert.equal(await status.textContent(), `2 of ${total}`);
    await find.press('Shift+Enter');
    assert.equal(await status.textContent(), `1 of ${total}`);
    await t.win.getByRole('button', { name: 'Whole Word' }).click();
    const whole = count(typed(scene('The Lamplighter’s Debt')), 'the');
    assert.ok(whole < total);
    await t.win.waitForFunction((n) => document.querySelector('[role="search"] [aria-live]')?.textContent?.endsWith(`of ${n}`), whole);
  });

  test('Ctrl+H replaces one, then all, in the scene: styles kept, today’s words unchanged', async () => {
    const words = today();
    await t.win.keyboard.press('Control+h');
    await t.win.getByRole('textbox', { name: 'Find' }).fill('counted');
    const replaceWith = t.win.getByRole('textbox', { name: 'Replace With' });
    await replaceWith.fill('tallied');
    await t.win.getByRole('button', { name: 'Replace', exact: true }).click();
    await t.saved();
    assert.equal(count(scene('The Lamplighter’s Debt').text, 'tallied'), 1);
    await t.win.getByRole('button', { name: 'Replace All' }).click();
    await t.saved();
    const debt = scene('The Lamplighter’s Debt');
    assert.equal(count(debt.text, 'counted'), 0);
    assert.equal(count(debt.text, 'tallied'), 2);
    assert.match(await mainPane().locator('[contenteditable="true"]').first().innerText(), /had tallied the seconds/);
    assert.equal(today(), words, 'replacing isn’t writing');
    // Mentions are left alone.
    assert.ok(debt.links.length > 0);
  });

  test('the whole book: matches listed by scene; what’s just typed is replaced too; Replace All asks, then one Undo', async () => {
    await typeAtEnd(mainPane(), ' The causeway again.');
    // No pause: the book's Replace All saves what's typed first.
    await t.win.getByRole('textbox', { name: 'Find' }).fill('causeway');
    await t.win.getByRole('tab', { name: 'Whole Book' }).click();
    const list = t.win.getByRole('list', { name: 'Matches In The Book' });
    await list.getByRole('button').first().waitFor();
    await t.win.getByRole('textbox', { name: 'Replace With' }).fill('seawall');
    await t.win.getByRole('button', { name: 'Replace All' }).click();
    const confirm = t.win.getByRole('alertdialog');
    await confirm.waitFor();
    const said = Number((await confirm.getByRole('heading').textContent())!.match(/Replace (\d+)/)![1]);
    // Asking saved what was just typed: it's among the matches.
    await t.saved();
    assert.match(scene('The Lamplighter’s Debt').text, /The causeway again\.$/);
    const before = inBook().map((s) => [s.id, s.text, s.words]);
    const expected = inBook().reduce((n, s) => n + count(typed(s), 'causeway'), 0);
    const words = today();
    assert.equal(said, expected);
    await confirm.getByRole('button', { name: 'Replace All' }).click();
    await t.saved();
    const after = inBook();
    assert.equal(after.reduce((n, s) => n + count(typed(s), 'causeway'), 0), 0);
    assert.equal(after.reduce((n, s) => n + count(typed(s), 'seawall'), 0), expected);
    assert.match(scene('The Lamplighter’s Debt').text, /The seawall again\.$/);
    assert.match(await mainPane().locator('[contenteditable="true"]').first().innerText(), /The seawall again\./, 'the open scene shows it');
    assert.equal(today(), words);

    await t.win.getByRole('button', { name: 'Undo Replace' }).click();
    await t.saved();
    const undone = new Map(live<any>(t.vault().scenes).map((s) => [s.id, [s.text, s.words]]));
    for (const [id, text, w] of before) assert.deepEqual(undone.get(id), [text, w]);
    await list.getByRole('button').first().click();
    await t.win.keyboard.press('Escape');
    await t.win.getByRole('search').waitFor({ state: 'detached' });
  });

  test('right-clicking text: the spelling menu is asked for in the text, not where the app has its own menu, and never pops up in a test', async () => {
    await t.app.evaluate(({ BrowserWindow, Menu }) => {
      const seen = { events: 0, editable: 0, popups: 0 };
      (globalThis as any).__menus = seen;
      Menu.prototype.popup = function () {
        seen.popups++;
      };
      BrowserWindow.getAllWindows()[0]!.webContents.on('context-menu', (_e, p) => {
        seen.events++;
        if (p.isEditable) seen.editable++;
      });
    });
    const seen = () => t.app.evaluate(() => (globalThis as any).__menus as { events: number; editable: number; popups: number });
    await mainPane().locator('[contenteditable="true"] p').first().click({ button: 'right' });
    await t.win.waitForTimeout(300);
    assert.deepEqual(await seen(), { events: 1, editable: 1, popups: 0 });
    // The binder's own menu (Radix) takes the right-click: Chromium never asks for ours.
    await aside().getByRole('link', { name: /Low Tide/ }).click({ button: 'right' });
    await t.win.getByRole('menu').waitFor();
    await t.win.keyboard.press('Escape');
    await t.win.waitForTimeout(300);
    assert.equal((await seen()).events, 1);
  });

  test('a script and a session: side by side and Find', async () => {
    await section(t.win, 'Filmmaking');
    await rail(t.win, 'Script');
    await aside().getByRole('link', { name: /^1 · The Furnace/ }).click();
    await t.win.getByRole('button', { name: 'Side By Side', exact: true }).click();
    await side().getByRole('button', { name: 'Show Beside' }).waitFor();
    await t.win.keyboard.press('Control+Backslash');
    await side().waitFor({ state: 'detached' });

    await section(t.win, 'Tabletop');
    await rail(t.win, 'Sessions');
    // A session with words in it, by name: Sessions opens the one last worked on, and the sample's are all made in the
    // same moment or two, so which is last (Session 3, still empty) depends on the clock.
    await aside().getByRole('link', { name: /Session 2 · The Breakwater/ }).click();
    await mainPane().getByText('Breakwater', { exact: false }).first().waitFor();
    // (Focused, not clicked: a click could land on a mention, which opens its entry.)
    await mainPane().locator('[contenteditable="true"]').first().focus();
    await t.win.keyboard.press('Control+f');
    await t.win.getByRole('textbox', { name: 'Find' }).fill('the');
    // The bar remembers it was looking through the whole book.
    await t.win.getByRole('tab', { name: 'Whole Log' }).waitFor();
    await t.win.getByRole('tab', { name: 'This Session' }).click();
    await t.win.waitForFunction(() => /^\d+ of \d+$/.test(document.querySelector('[role="search"] [aria-live]')?.textContent ?? ''));
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
