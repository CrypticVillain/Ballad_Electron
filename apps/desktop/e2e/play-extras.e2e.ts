/**
 * Play's extras, on the demo game (demo-game.ts): the Library's random tables
 * (Ballad's samples, one made and pasted in, what's wrong with it said, rolled
 * here and into the chat, /gtable for the GM alone), macros on the hotbar
 * (a value from a sheet, a question as it runs, a table's roll, number keys,
 * reordered, a name no sheet has), and a scene's ambience and sound effects
 * (layers under the music, their volume, Stop The Scene and Undo, none of it
 * in the game log by itself). Then a player joining late: the layers where
 * everyone else is, their own macros (not the GM's), no tables of the GM's.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { launch, live, newWindow, openWorldMenu, section, type Launched } from './app';
import { demoGame } from './demo-game';

type Sound = { src: string; at: number; volume: number; loop: boolean; muted: boolean; paused: boolean; error: number | null };
/** Everything a Play window has for the table now (play/window/music). */
const sounds = (page: Page) => page.evaluate(() => (window as unknown as { __balladSounds?: () => Sound[] }).__balladSounds?.() ?? []);
/** What it's playing: each sound's file, where it is, how loud. */
const sounding = async (page: Page) => (await sounds(page)).filter((a) => !a.paused);

describe('Play: tables, macros, ambience', () => {
  let t: Launched;
  let play: Page;
  const playErrors: string[] = [];
  const game = demoGame(() => t);
  const { demo, of, account, until, switchTo } = game;
  const watch = (page: Page) => {
    page.setDefaultTimeout(15_000);
    page.on('pageerror', (e) => playErrors.push(String(e)));
  };
  before(async () => {
    t = await launch();
    await section(t.win, 'Play');
    await game.setUp();
    await t.win.getByRole('button', { name: 'Open Play: Demo: The Goblin Road' }).click();
    play = await newWindow(t);
    watch(play);
    await play.getByRole('application').waitFor();
  });
  after(() => t.close());

  const road = () => of('playScenes').find((s) => s.name === 'The Goblin Road');
  const track = (library: string) => live<any>(t.vault().music).find((m) => m.library === library);
  const cards = (kind: string) => of('tableLog').filter((e) => e.kind === 'card' && e.card.kind === kind);

  test('Library → Tables: the samples, one made, pasted in, what’s wrong said; rolled here, to the chat, and for the GM alone', async () => {
    await play.getByRole('complementary', { name: 'Scenes' }).getByRole('button', { name: 'Library', exact: true }).click();
    await play.getByRole('button', { name: /^Tables/ }).click();
    await play.getByRole('button', { name: 'Add Sample Tables' }).first().click();
    await until('the samples in the campaign', () => of('randomTables').length === 4);
    await play.getByRole('textbox', { name: 'Table name' }).and(play.locator('[value="Road Encounters"]')).waitFor();
    await play.getByRole('button', { name: 'Roll', exact: true }).click();
    const result = play.locator('[data-result]').first();
    await result.waitFor();
    assert.doesNotMatch(await result.innerText(), /\[\[|\{/, 'its tables rolled on, its dice rolled');

    // A new table: what's wrong with it is said, and it isn't rolled.
    await play.getByRole('button', { name: 'New Table' }).click();
    await play.getByRole('textbox', { name: 'Table name' }).fill('Camp Visitors');
    await play.getByRole('textbox', { name: 'Row 1', exact: true }).fill('A curious fox');
    await play.getByRole('spinbutton', { name: 'Row 1 to' }).fill('3');
    await play.getByRole('alert', { name: 'Problems' }).getByText('Nothing for 4–6.').waitFor();
    await play.getByRole('button', { name: 'Roll', exact: true }).click();
    await play.getByText('Not Rolled').waitFor();
    assert.equal(await play.locator('[data-result]').count(), 0);
    // Rows pasted in, as from a document.
    await play.getByRole('button', { name: 'Paste Rows' }).click();
    const paste = play.getByRole('dialog', { name: 'Paste Rows' });
    await paste.getByRole('textbox', { name: 'Rows to paste' }).fill('d6,Visitor\n1-3,A curious fox\n4-5,"A lost shepherd, cold"\n6,[[Pockets And Packs]] left by someone');
    await paste.getByText('3 rows, by a roll of d6.').waitFor();
    await paste.getByRole('button', { name: 'Replace The Rows' }).click();
    await play.getByRole('alert', { name: 'Problems' }).waitFor({ state: 'detached' });
    await until('the pasted rows', () => of('randomTables').find((x) => x.name === 'Camp Visitors')?.rows.length === 3);
    const camp = of('randomTables').find((x) => x.name === 'Camp Visitors');
    assert.deepEqual(camp.rows.map((r: any) => [r.from, r.to, r.text]), [
      [1, 3, 'A curious fox'],
      [4, 5, 'A lost shepherd, cold'],
      [6, 6, '[[Pockets And Packs]] left by someone'],
    ]);
    await play.getByRole('button', { name: 'Roll', exact: true }).click();
    await play.locator('[data-result]').first().waitFor();
    // Duplicated, and the copy deleted (to the Trash).
    await play.getByRole('button', { name: 'Duplicate' }).click();
    await play.getByRole('textbox', { name: 'Table name' }).and(play.locator('[value="Camp Visitors (Copy)"]')).waitFor();
    await play.getByRole('button', { name: 'Delete Table' }).click();
    await play.getByRole('alertdialog').getByRole('button', { name: 'Delete Table' }).click();
    await until('the copy in the Trash', () => live<any>(t.vault().randomTables).every((x) => x.name !== 'Camp Visitors (Copy)') && Object.values<any>(t.vault().randomTables).some((x) => x.name === 'Camp Visitors (Copy)' && x.deletedAt));

    // Rolled into the chat: to everyone, and /gtable for the GM alone.
    await play.getByRole('navigation', { name: 'Tables' }).getByRole('button', { name: /Tavern Rumors/ }).click();
    await play.getByRole('button', { name: 'Roll To The Chat' }).click();
    await until('a rumor in the chat, for everyone', () => cards('table').some((e) => e.card.title === 'Tavern Rumors' && !e.to));
    await play.getByRole('button', { name: 'Chat', exact: true }).click();
    const chat = play.getByRole('complementary', { name: 'Chat' });
    await chat.locator('[data-card="table"]').filter({ hasText: 'Tavern Rumors' }).waitFor();
    await chat.getByRole('textbox', { name: 'Message' }).fill('/gtable road weather');
    await chat.getByRole('button', { name: 'Send' }).click();
    await until('the weather for the GM alone', () => cards('table').some((e) => e.card.title === 'Road Weather' && e.to?.length === 0));
    await chat.getByRole('textbox', { name: 'Message' }).fill('/table Nowhere');
    await chat.getByRole('button', { name: 'Send' }).click();
    await play.getByText('There’s no table called “Nowhere”').waitFor();
    await play.getByRole('button', { name: 'Chat', exact: true }).click();
  });

  test('macros: a sheet’s value and a question, a table’s roll, number keys, reordered; a name no sheet has', async () => {
    await play.getByRole('complementary', { name: 'Scenes' }).getByRole('button', { name: /^The Goblin Road/ }).click();
    await play.getByRole('application').waitFor();
    const bar = play.getByRole('toolbar', { name: 'Macros' });
    await bar.getByRole('button', { name: 'New Macro' }).click();
    let dialog = play.getByRole('dialog', { name: 'New Macro' });
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Sneak');
    await dialog.getByRole('textbox', { name: /^Lines/ }).fill('/r 1d20+@{dex_mod}+?{Bonus|0} Sneaking\n/gtable Road Weather');
    await dialog.getByText('It asks: Bonus (0 if left empty).').waitFor();
    await dialog.getByRole('radio', { name: 'Footprints' }).click();
    await dialog.getByRole('radio', { name: 'Green' }).click();
    await dialog.getByRole('button', { name: 'Add Macro' }).click();
    await dialog.waitFor({ state: 'detached' });
    await until('the GM’s macro, kept with the campaign', () => of('macros').some((m) => m.name === 'Sneak' && m.icon === 'footprints' && m.color === 'green'));

    // The GM has no one picked: whose DEX? Said, and nothing sent.
    const before = of('tableLog').length;
    await play.locator('body').press('1');
    await play.getByText(/needs a character/).waitFor();
    assert.equal(of('tableLog').length, before);
    // Whose sheet: Pip's. Then 1 asks for the bonus, and rolls with Pip's DEX.
    await play.getByRole('button', { name: 'Sheet', exact: true }).click();
    await play.getByRole('complementary', { name: 'Sheet' }).getByRole('combobox', { name: 'Whose sheet' }).click();
    await play.getByRole('option', { name: 'Pip Thistlewood' }).click();
    await play.getByRole('button', { name: 'Close the sheet' }).click();
    await play.locator('body').press('1');
    const ask = play.getByRole('dialog', { name: 'Sneak' });
    await ask.getByRole('textbox', { name: 'Bonus' }).fill('2');
    await ask.getByRole('textbox', { name: 'Bonus' }).press('Enter');
    const pip = of('pcs').find((p) => p.name === 'Pip Thistlewood');
    const dex = Math.floor((pip.abilities.dex - 10) / 2);
    const signed = (n: number) => (n < 0 ? `${n}` : `+${n}`);
    await until('Pip’s sneaking roll', () => cards('roll').some((e) => e.card.title === 'Sneaking' && e.card.rolls[0].expression === `1d20${signed(dex)}+2`));
    await until('and the weather, its second line', () => cards('table').filter((e) => e.card.title === 'Road Weather' && e.to?.length === 0).length === 2);

    // A second; Move Left, then dragged back.
    await bar.getByRole('button', { name: 'New Macro' }).click();
    dialog = play.getByRole('dialog', { name: 'New Macro' });
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Shout');
    await dialog.getByRole('textbox', { name: /^Lines/ }).fill('/em shouts a warning');
    await dialog.getByRole('button', { name: 'Add Macro' }).click();
    await dialog.waitFor({ state: 'detached' });
    const order = () => [...of('macros')].sort((a, b) => a.order - b.order).map((m) => m.name);
    await until('two macros', () => order().length === 2);
    await bar.getByRole('button', { name: 'Shout (2)' }).click({ button: 'right' });
    await play.getByRole('menuitem', { name: 'Move Left' }).click();
    await until('Shout first', () => order().join() === 'Shout,Sneak');
    await bar.getByRole('button', { name: 'Shout (1)' }).waitFor();
    await play.locator('body').press('1');
    await play.getByRole('button', { name: 'Chat', exact: true }).click();
    await play.getByRole('complementary', { name: 'Chat' }).getByText('shouts a warning').waitFor();
    await play.getByRole('button', { name: 'Chat', exact: true }).click();
    await bar.getByRole('button', { name: 'Sneak (2)' }).dragTo(bar.getByRole('button', { name: 'Shout (1)' }));
    await until('Sneak first again', () => order().join() === 'Sneak,Shout');

    // A name no sheet has: the editor says so.
    await bar.getByRole('button', { name: 'Sneak (1)' }).click({ button: 'right' });
    await play.getByRole('menuitem', { name: 'Edit' }).click();
    dialog = play.getByRole('dialog', { name: 'Edit Macro' });
    await dialog.getByRole('textbox', { name: /^Lines/ }).fill('/r 1d20+@{luck}');
    await dialog.getByRole('alert').getByText(/There’s no @\{luck\} on a sheet/).waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    assert.match(of('macros').find((m) => m.name === 'Sneak').text, /dex_mod/, 'unchanged');
  });

  test('ambience under the music and a sound effect, for everyone: not in the game log; Stop The Scene stops them, Undo brings them back', async () => {
    const events = () => of('gameLog').length;
    const panel = play.getByRole('complementary', { name: 'Scene settings' });
    await panel.waitFor();
    const battle = track('medieval-battle');
    const exploring = track('medieval-exploration');
    await panel.getByRole('button', { name: 'Add Ambience' }).click();
    await play.locator('[data-slot="popover-content"]').getByRole('button', { name: /^Battle/ }).click();
    await until('a layer on the scene', () => road().ambience?.[0]?.trackId === battle.id);
    await t.saved();
    const logged = events();
    await panel.getByRole('button', { name: 'Start the layer Battle' }).click();
    await until('the layer playing for the table', () => Boolean(road().ambiencePlaying?.[battle.id]));
    await play.getByLabel('Ambience playing').filter({ hasText: 'Battle' }).waitFor();
    await play.getByLabel('Now playing').filter({ hasText: 'Exploration' }).waitFor();
    // Both at once, the layer at half (its own volume) of this window's 0.8.
    const playingNow = async (what: string, ok: (list: Awaited<ReturnType<typeof sounding>>) => boolean, page = play) => {
      for (let i = 0; i < 100; i++) {
        const list = await sounding(page);
        if (ok(list)) return list;
        await page.waitForTimeout(100);
      }
      assert.fail(`never: ${what} (playing: ${JSON.stringify(await sounding(page))})`);
    };
    const of_ = (list: Awaited<ReturnType<typeof sounding>>, file: string) => list.find((a) => a.src.includes(file));
    await playingNow('the music and the layer, together', (l) => Boolean(of_(l, exploring.file)) && of_(l, battle.file)?.loop === true && Math.abs(of_(l, battle.file)!.volume - 0.4) < 0.01);
    // Its volume, for everyone.
    await panel.getByRole('slider', { name: 'Battle volume' }).fill('0.25');
    await until('the layer quieter', () => road().ambience[0].volume === 0.25);
    await playingNow('the layer quieter here too', (l) => Math.abs((of_(l, battle.file)?.volume ?? 0) - 0.2) < 0.01);
    // A sound effect, once.
    await panel.getByRole('button', { name: 'Add Sound' }).click();
    await play.locator('[data-slot="popover-content"]').getByRole('button', { name: /^Exploration/ }).click();
    await panel.getByRole('button', { name: 'Play the sound Exploration' }).click();
    await until('the sound played', () => road().sounds?.length === 1);
    await playingNow('the sound, once', (l) => l.some((a) => a.src.includes(exploring.file) && !a.loop));
    await t.saved();
    assert.equal(events(), logged, 'how the table sounds isn’t something done in the game');

    // Stop The Scene: all of it stops. Undo brings back the scene, and the layer where it was.
    const startedAt = road().ambiencePlaying[battle.id];
    await play.getByRole('button', { name: 'Stop The Scene' }).click();
    await until('everything stopped', () => !demo().tabletop.live && Object.keys(road().ambiencePlaying ?? {}).length === 0 && !road().sounds?.length && !road().nowPlaying);
    await playingNow('silence', (l) => l.length === 0);
    await play.getByRole('banner').getByRole('button', { name: 'Undo' }).click();
    await until('the scene back, its layer too', () => demo().tabletop.live?.sceneId === road().id && road().ambiencePlaying?.[battle.id] === startedAt);
    assert.equal(road().sounds?.length ?? 0, 0, 'a sound effect, played once, isn’t played again');
    await playingNow('the layer playing again', (l) => Boolean(of_(l, battle.file)));
    await play.getByRole('banner').getByRole('button', { name: 'Redo' }).click();
    await until('stopped again', () => !demo().tabletop.live);
    // Started again: the layer set to start with the scene starts.
    await play.getByRole('button', { name: /^Start (The|This) Scene/ }).click();
    await until('the scene started, its layer with it', () => demo().tabletop.live?.sceneId === road().id && Boolean(road().ambiencePlaying?.[battle.id]));
    await t.saved();
  });

  test('a player joining late: the layer where everyone else is; their own macros, not the GM’s; no tables of the GM’s', async () => {
    const battle = track('medieval-battle');
    const startedAt = Date.parse(road().ambiencePlaying[battle.id]);
    await play.close();
    await switchTo(/Riley.*Plays Garrick Stone/);
    await openWorldMenu(t.win);
    await t.win.getByRole('group', { name: 'Section' }).getByRole('menuitem', { name: 'Play', exact: true }).hover();
    await t.win.locator('[data-slot="dropdown-menu-sub-content"]').getByRole('menuitem', { name: 'Play Demo: The Goblin Road' }).click();
    const player = await newWindow(t);
    watch(player);
    await player.getByText('Playing Garrick Stone').waitFor();
    await player.getByLabel('Ambience playing').filter({ hasText: 'Battle' }).waitFor();
    let layer: { at: number } | undefined;
    for (let i = 0; i < 100 && !layer; i++) {
      layer = (await sounding(player)).find((a) => a.src.includes(battle.file) && a.at > 0);
      if (!layer) await player.waitForTimeout(100);
    }
    assert.ok(layer, `the layer plays for the player (has: ${JSON.stringify(await sounds(player))})`);
    const duration = battle.duration;
    const expected = ((Date.now() - startedAt) / 1000) % duration;
    assert.ok(Math.abs(layer.at - expected) < 4 || Math.abs(layer.at - expected) > duration - 4, `where everyone else is: ${layer.at} s, not ${expected} s`);

    // Their hotbar: none of the GM's macros. One of their own, with Garrick's DEX.
    const bar = player.getByRole('toolbar', { name: 'Macros' });
    assert.equal(await bar.getByRole('button', { name: /Sneak/ }).count(), 0, 'the GM’s macros are the GM’s');
    await bar.getByRole('button', { name: 'New Macro' }).click();
    const dialog = player.getByRole('dialog', { name: 'New Macro' });
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Dodge');
    await dialog.getByRole('textbox', { name: /^Lines/ }).fill('/r 1d20 + @{dex_save} Dodging');
    await dialog.getByRole('button', { name: 'Add Macro' }).click();
    await dialog.waitFor({ state: 'detached' });
    await bar.getByRole('button', { name: 'Dodge (1)' }).click();
    const riley = account('Riley').id;
    const garrick = of('pcs').find((p) => p.name === 'Garrick Stone');
    const dexSave = Math.floor((garrick.abilities.dex - 10) / 2) + (garrick.saves.includes('dex') ? 2 + Math.floor((garrick.level - 1) / 4) : 0);
    const sign = dexSave < 0 ? `${dexSave}` : `+${dexSave}`;
    await until('Riley’s roll, in the campaign', () => cards('roll').some((e) => e.accountId === riley && e.card.title === 'Dodging' && e.card.rolls[0].expression === `1d20${sign}`));
    await until('Riley’s macro, kept with the campaign as theirs', () => of('macros').some((m) => m.name === 'Dodge' && m.accountId === riley));

    // The GM's tables: not theirs to roll, nor to see rolled for the GM.
    await player.getByRole('button', { name: 'Chat', exact: true }).click();
    const chat = player.getByRole('complementary', { name: 'Chat' });
    await chat.locator('[data-card="table"]').filter({ hasText: 'Tavern Rumors' }).waitFor();
    assert.equal(await chat.locator('[data-card="table"]').filter({ hasText: 'Road Weather' }).count(), 0, 'the GM’s hidden rolls stay hidden');
    await chat.getByRole('textbox', { name: 'Message' }).fill('/table Tavern Rumors');
    await chat.getByRole('button', { name: 'Send' }).click();
    await player.getByText('Only the GM rolls on the campaign’s tables').waitFor();
    // Muting is theirs: the layer goes quiet here, and plays on for the table.
    await player.getByRole('button', { name: 'Mute' }).click();
    await player.waitForFunction(() => (window as unknown as { __balladSounds: () => { muted: boolean }[] }).__balladSounds().every((a) => a.muted));
    assert.ok(road().ambiencePlaying?.[battle.id]);
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
    assert.deepEqual(playErrors, []);
  });
});
