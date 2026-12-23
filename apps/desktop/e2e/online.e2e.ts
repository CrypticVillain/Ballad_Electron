/**
 * A campaign online (docs/shared-table.md, phases 2 and 3): two copies of
 * Ballad on this computer, a GM's and a player's (each its own profile, so its
 * own data), talking through a server this test starts (the cloud in memory
 * over HTTP: src/main/table/cloud/wire.ts; nothing real, nothing leaves the
 * computer). The GM sets up the demo game, puts it online and makes an
 * invite link; the player pastes it on Play's Home, sees whose campaign it
 * is, joins, and is let in by the GM's Ballad; the GM gives them Garrick
 * Stone to play. Then they play: the player moves Garrick (and can't move
 * another's token, even by sending it), chats and whispers to the GM, attacks
 * a goblin (the GM's computer works out the hit: the player never has its
 * armor class) and ends their turn; their computer drops, what they do
 * meanwhile waits, and on reconnecting it goes and they catch up. When the
 * GM's Ballad closes, the player keeps the table and is told. Every window
 * stays behind yours, as every test's do (app.ts).
 *
 * Maps and music (phase 4): the GM shows a scene on a Library map (nothing is
 * uploaded: the player's Ballad has it), then one on a picture of their own
 * (uploaded once, sealed; the player sees it appear), and starts a track of
 * their own, which the player's window plays.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import { FakeTableCloud } from '../src/main/table/cloud/fakeServer';
import { serveFakeCloud } from '../src/main/table/cloud/wire';
import { choose, focusedWindows, go, launch, live, newWindow, openWorldMenu, section, userDataDir, type Launched } from './app';
import { demoGame } from './demo-game';

/** The Library's files that come with Ballad (a map, a track), and files of the GM's own made from them (other bytes: not the Library's). */
const LIBRARY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/renderer/public/library');
const OWN = path.join(os.tmpdir(), `ballad-e2e-online-${process.pid}`);
function ownFiles() {
  mkdirSync(OWN, { recursive: true });
  const map = path.join(OWN, 'The Old Mill.png');
  const track = path.join(OWN, 'Old Mill Theme.mp3');
  // (A PNG or an MP3 with more after its end is still one: these are the GM's own, not the Library's.)
  writeFileSync(map, Buffer.concat([readFileSync(path.join(LIBRARY, 'maps/5-room-river.png')), Buffer.from(`the GM's own map ${process.pid}`)]));
  writeFileSync(track, Buffer.concat([readFileSync(path.join(LIBRARY, 'music/kings-feast.mp3')), Buffer.from(`the GM's own track ${process.pid}`)]));
  return { map, track };
}
/** Every file under a folder whose name is `name`. */
const findFile = (dir: string, name: string): string[] => {
  try {
    return readdirSync(dir).flatMap((f) => {
      const p = path.join(dir, f);
      return statSync(p).isDirectory() ? findFile(p, name) : f === name ? [p] : [];
    });
  } catch {
    return [];
  }
};

describe('a campaign online: a GM and a player on two computers', () => {
  let served: Awaited<ReturnType<typeof serveFakeCloud>>;
  const cloud = new FakeTableCloud();
  let gm: Launched;
  let player: Launched;
  let gmPlay: Page;
  let playerPlay: Page;
  let link = '';
  const game = demoGame(() => gm);
  const { demo, of, until } = game;
  const road = () => of('playScenes').find((s) => s.name === 'The Goblin Road');
  const garrick = () => of('pcs').find((p) => p.name === 'Garrick Stone');
  const tokenOf = (pcName: string) => of('tokens').find((x) => x.sceneId === road().id && x.refId === of('pcs').find((p) => p.name === pcName).id);
  /** The player's Monospace id (made up by the test's server), and their name at the table. */
  const playerUser = () => [...[...cloud.spaces.values()][0]!.members].find(([, m]) => m.role === 'player')![0];
  const playerName = () => (demo().tabletop.members ?? []).find((m: { online?: boolean }) => m.online).name as string;
  const chatOf = (page: Page) => page.getByRole('complementary', { name: 'Chat' });
  const openChat = async (page: Page) => {
    if (!(await chatOf(page).count())) await page.getByRole('button', { name: 'Chat', exact: true }).click();
  };

  before(async () => {
    served = await serveFakeCloud(cloud);
    const env = { BALLAD_TABLE_SERVER: served.url };
    [gm, player] = await Promise.all([launch(undefined, false, { env }), launch(undefined, false, { profile: 'player', env })]);
  });
  after(async () => {
    await Promise.all([gm?.close(), player?.close()]);
    await served?.close();
  });

  test('the GM sets up the demo game, puts it online and makes an invite link', async () => {
    await section(gm.win, 'Play');
    await game.setUp();
    await gm.win.getByRole('button', { name: 'Players: Demo: The Goblin Road' }).click();
    const dialog = gm.win.getByRole('dialog', { name: /^Players/ });
    const online = dialog.getByLabel('Online', { exact: true });
    await online.getByRole('button', { name: 'Put Online' }).click();
    const field = online.getByRole('textbox', { name: 'Invite link' });
    await field.waitFor();
    link = await field.inputValue();
    assert.match(link, /^https:\/\/monospacelabs\.dev\/ballad\/join#[0-9A-Z]{57}$/);
    assert.equal(cloud.spaces.size, 1, 'the table is made');
    await gm.win.keyboard.press('Escape');
  });

  test('the player pastes it, sees whose campaign it is, joins, and the GM\'s Ballad lets them in; the GM gives them Garrick', async () => {
    await section(player.win, 'Play');
    const join = player.win.getByRole('region', { name: 'Join A Table Online' });
    await join.getByRole('textbox', { name: 'Invite link' }).fill(link);
    await join.getByLabel('Invite').filter({ hasText: 'invites you to Demo: The Goblin Road' }).waitFor();
    await join.getByRole('button', { name: 'Join Without One' }).click();
    // Let in by the GM's computer, without the GM doing anything: then it's one of theirs to play.
    const theirs = player.win.getByRole('region', { name: 'You’re A Player In' });
    await theirs.getByText(/You Play · online · GM:/).waitFor({ timeout: 30_000 });
    await gm.saved();
    await until('a player online in the campaign', () => (demo().tabletop.members ?? []).some((m: { online?: boolean }) => m.online));
    // The GM's party sheet: Garrick is played by the player online now.
    await section(gm.win, 'Tabletop');
    await openWorldMenu(gm.win);
    await gm.win.getByRole('menuitemradio', { name: 'Demo: The Goblin Road' }).click();
    await go(gm.win, `/party/${garrick().id}`);
    await choose(gm.win, 'Account that plays them', `Played by: ${playerName()}`);
    await until('Garrick theirs', () => garrick().ownerAccountId === playerUser());
  });

  test('both at the table: who\'s there; the player moves Garrick, never another\'s token, even by sending it', async () => {
    await gm.win.keyboard.press('Escape');
    await section(gm.win, 'Play');
    await gm.win.getByRole('button', { name: 'Open Play: Demo: The Goblin Road' }).click();
    gmPlay = await newWindow(gm);
    gmPlay.setDefaultTimeout(15_000);
    await gmPlay.getByRole('application').waitFor();
    await player.win.getByRole('region', { name: 'You’re A Player In' }).getByRole('button', { name: /^Open Play: Demo: The Goblin Road/ }).click();
    playerPlay = await newWindow(player);
    playerPlay.setDefaultTimeout(20_000);
    await playerPlay.getByRole('status', { name: 'Playing Online' }).waitFor();
    await playerPlay.getByText('Playing Garrick Stone').waitFor();
    // Who's at the table, each side: the GM and the player, here and watching.
    await playerPlay.getByRole('list', { name: 'At The Table' }).locator('[data-here="yes"][data-watching="yes"]').filter({ hasText: '· GM' }).waitFor({ timeout: 30_000 });
    await gmPlay.getByRole('list', { name: 'At The Table' }).locator(`[data-person="${playerName()}"][data-here="yes"][data-watching="yes"]`).filter({ hasNotText: '· GM' }).waitFor({ timeout: 30_000 });
    // Garrick, dragged two squares right: the GM's computer takes it.
    const g = tokenOf('Garrick Stone');
    const box = (await playerPlay.locator(`[data-token="${g.id}"]`).boundingBox())!;
    await playerPlay.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await playerPlay.mouse.down();
    await playerPlay.mouse.move(box.x + box.width * 2.5, box.y + box.height / 2, { steps: 8 });
    await playerPlay.mouse.up();
    await until('Garrick moved on the GM’s computer', () => tokenOf('Garrick Stone').x > g.x);
    // Ilsa's token (Morgan's), sent as if the player's window had moved it: the GM's computer refuses it.
    const ilsa = tokenOf('Ilsa Marrow');
    const owner = new URLSearchParams(new URL(playerPlay.url()).hash.split('?')[1] ?? '').get('owner')!;
    await playerPlay.evaluate(({ owner, token }) => (window as any).api.table.send(owner, [{ collection: 'tokens', id: token.id, record: { ...token, x: token.x + 500 } }]), { owner, token: { ...ilsa } });
    await until('a verdict sent back', () => cloud.wire.filter((w) => w.event === 'verdict').length >= 2);
    await gm.saved();
    assert.equal(tokenOf('Ilsa Marrow').x, ilsa.x, 'not theirs to move');
  });

  test('the player chats and whispers to the GM; the GM\'s window has both', async () => {
    await openChat(playerPlay);
    await playerPlay.getByRole('textbox', { name: 'Message' }).fill('Hello from afar!');
    await playerPlay.getByRole('button', { name: 'Send' }).click();
    await openChat(gmPlay);
    await chatOf(gmPlay).getByRole('list', { name: 'Messages' }).getByText('Hello from afar!').waitFor({ timeout: 20_000 });
    await chatOf(playerPlay).getByRole('combobox', { name: 'Send to' }).click();
    await playerPlay.getByRole('option', { name: /\(the GM\) · private/ }).click();
    await playerPlay.getByRole('textbox', { name: 'Message' }).fill('Psst: I trust nobody.');
    await playerPlay.getByRole('button', { name: 'Send' }).click();
    await chatOf(gmPlay).locator('[data-whisper]').getByText('Psst: I trust nobody.').waitFor({ timeout: 20_000 });
    await gm.saved();
    // For the GM alone, on the GM's computer (by their own account there), from the player (by their Monospace account).
    const whisper = live<any>(gm.vault().tableLog).find((e) => e.text === 'Psst: I trust nobody.');
    assert.deepEqual([whisper.to, whisper.accountId], [[game.registry().activeId], playerUser()]);
  });

  test('the player attacks a goblin: the GM\'s computer works out the hit, and the player\'s card shows it, with no armor class', async () => {
    const goblin = of('tokens').find((x) => x.name === 'Goblin' && x.sceneId === road().id);
    await playerPlay.locator(`[data-token="${goblin.id}"]`).dispatchEvent('contextmenu');
    await playerPlay.getByRole('status', { name: 'Targets' }).getByText(/Goblin/).waitFor();
    await playerPlay.getByRole('button', { name: 'Sheet', exact: true }).click();
    const sheet = playerPlay.getByRole('complementary', { name: 'Sheet' });
    await sheet.getByRole('button', { name: 'Attack with Longsword', exact: true }).click();
    const card = chatOf(playerPlay).locator('[data-card]').filter({ hasText: 'Longsword' }).last();
    await card.locator('[data-target="Goblin"] [data-hit]').waitFor({ timeout: 20_000 });
    const shown = await card.locator('[data-target="Goblin"] [data-hit]').getAttribute('data-hit');
    assert.equal(await card.getByText(/AC \d+/).count(), 0, 'no armor class on the player’s card');
    await gm.saved();
    const entry = live<any>(gm.vault().tableLog).filter((e) => e.card?.title?.includes('Longsword')).at(-1);
    const target = entry.card.targets.find((x: { tokenId: string }) => x.tokenId === goblin.id);
    assert.equal(typeof target.ac, 'number', 'the GM’s computer knows the AC');
    assert.equal(target.hits[0], shown, 'and worked out what the player sees');
    await playerPlay.getByRole('button', { name: 'Stop targeting' }).click();
    await sheet.getByRole('button', { name: 'Close the sheet' }).click();
  });

  test('the player ends their turn', async () => {
    await gmPlay.getByRole('button', { name: 'Start Combat' }).click();
    const order = gmPlay.getByRole('region', { name: 'Turn order' });
    for (let i = 0; i < 16 && !(await order.locator('li[aria-current="true"]').textContent())?.includes('Garrick Stone'); i++) await order.getByRole('button', { name: 'Next' }).click();
    await order.locator('li[aria-current="true"]').filter({ hasText: 'Garrick Stone' }).waitFor();
    await gm.saved();
    const turn = road().combat.turn;
    const end = playerPlay.getByRole('region', { name: 'Turn order' }).getByRole('button', { name: 'End Turn' });
    await end.click({ timeout: 20_000 });
    await until('the turn moved on', () => road().combat.turn !== turn);
    assert.ok(live<any>(gm.vault().tableLog).some((e) => e.kind === 'system' && e.text === 'Garrick Stone ends their turn.'));
    await end.waitFor({ state: 'detached' });
  });

  /** The map on the player's board: loaded (a picture, at its size), and whose file it is. */
  const mapShown = (page: Page, file: string) => page.waitForFunction((f) => [...document.querySelectorAll('[role="application"] img')].some((i) => (i as HTMLImageElement).src.includes(f) && (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 100), file, { timeout: 30_000 });
  const putFiles = () => cloud.calls.filter((c) => c.endsWith(' putFile')).length;
  /** The GM's New Scene: a map from `tab` (its first, or the one the Open dialog gives), named `name`, then Show Scene. */
  const newScene = async (name: string, tab: 'Library Map' | 'Your Picture') => {
    await gmPlay.getByRole('complementary', { name: 'Scenes' }).getByRole('button', { name: 'New Scene' }).first().click();
    const dialog = gmPlay.getByRole('dialog', { name: 'New Scene' });
    await dialog.getByRole('tab', { name: tab }).click();
    if (tab === 'Library Map') await dialog.locator('ul button').first().click();
    else {
      await dialog.getByRole('button', { name: 'Choose A Picture…' }).click();
      await dialog.locator('img').first().waitFor();
    }
    await dialog.getByRole('textbox', { name: 'Name' }).fill(name);
    await dialog.getByRole('button', { name: 'Create Scene' }).click();
    await dialog.waitFor({ state: 'detached' });
    await gmPlay.getByRole('button', { name: 'Show Scene' }).click();
    await gm.saved();
    await until(`${name} shown`, () => demo().tabletop.live?.sceneId === of('playScenes').find((x) => x.name === name)?.id);
    return of('playScenes').find((x) => x.name === name);
  };

  test('a Library map: the GM shows a scene on it, and the player sees it without anything uploaded', async () => {
    const before = putFiles();
    const scene = await newScene('The Five Rooms', 'Library Map');
    await mapShown(playerPlay, scene.image);
    assert.equal(putFiles(), before, 'nothing uploaded: the player’s Ballad has the Library’s maps');
  });

  test('the GM\'s own map: uploaded once, sealed, and the player sees it appear', async () => {
    const own = ownFiles();
    await gm.app.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async (...args: unknown[]) => {
        const o = (args.at(-1) ?? {}) as { filters?: { extensions: string[] }[] };
        return { canceled: false, filePaths: [o.filters?.[0]?.extensions.includes('mp3') ? files.track : files.map] };
      };
    }, own);
    const before = new Set(cloud.files.keys());
    const scene = await newScene('The Old Mill', 'Your Picture');
    await mapShown(playerPlay, scene.image);
    const added = [...cloud.files.keys()].filter((k) => !before.has(k));
    assert.equal(added.length, 1, 'one file, uploaded once');
    // Sealed, under a name that says nothing: the server can't read it or tell what it is.
    assert.ok(added[0]!.split('/')[1] === 'table' && /^[0-9a-f]{32}$/.test(added[0]!.split('/')[2]!), added[0]);
    const held = Buffer.concat([...cloud.files.values()].map((b) => Buffer.from(b))).toString('latin1');
    assert.ok(!held.includes('the GM\'s own map') && !held.includes('IHDR'), 'nothing of it readable on the server');
    // Kept on the player's computer, beside their vault, under the table's folder.
    const kept = findFile(userDataDir('player'), scene.image);
    assert.equal(kept.length, 1);
    assert.match(kept[0]!, /tables[\\/][0-9a-f-]{36}[\\/]maps/);
    assert.deepEqual(readFileSync(kept[0]!), readFileSync(own.map));
    assert.equal(await playerPlay.getByRole('status', { name: /Couldn’t Load/ }).count(), 0);
  });

  test('the GM\'s own track: added, started for the table, and the player\'s window plays it', async () => {
    const before = cloud.files.size;
    await gmPlay.getByRole('button', { name: 'Music', exact: true }).first().click();
    await gmPlay.getByRole('button', { name: 'Add Music To The Library' }).click();
    await gmPlay.getByRole('button', { name: 'Listen to Old Mill Theme' }).waitFor();
    const mill = gmPlay.locator('main[data-surface="page"] li').filter({ hasText: 'The Old Mill' }).first();
    await mill.getByRole('button', { name: 'Add Music' }).click();
    await gmPlay.getByRole('button', { name: /Old Mill Theme/ }).last().click();
    await gm.saved();
    await until('the track on the scene', () => (of('playScenes').find((x) => x.name === 'The Old Mill').music?.tracks ?? []).length > 0);
    await gmPlay.getByRole('button', { name: /^Start (The|This) Scene/ }).click();
    await gm.saved();
    await until('the track playing for the table', () => Boolean(of('playScenes').find((x) => x.name === 'The Old Mill').nowPlaying?.trackId));
    const file = live<any>(gm.vault().music).find((t) => t.name === 'Old Mill Theme').file as string;
    // The player's window plays it once their computer has it: from where the table is.
    await playerPlay.waitForFunction((f) => ((window as any).__balladSounds() as { src: string; paused: boolean; error: number | null }[]).some((s) => s.src.includes(f) && !s.paused && s.error === null), file, { timeout: 45_000 });
    assert.equal(cloud.files.size, before + 1, 'the track, uploaded once');
    assert.equal(findFile(userDataDir('player'), file).length, 1, 'kept on the player’s computer');
  });

  test('the player\'s computer drops: what they do waits, and on reconnecting it goes, and they catch up', async () => {
    const user = playerUser();
    cloud.cut.add(user);
    await playerPlay.getByLabel('Reconnecting').waitFor({ timeout: 20_000 });
    // Meanwhile: the GM says something, and so does the player (it waits on their computer).
    await gmPlay.getByRole('textbox', { name: 'Message' }).fill('While you were away, the goblins regrouped.');
    await gmPlay.getByRole('button', { name: 'Send' }).click();
    await playerPlay.getByRole('textbox', { name: 'Message' }).fill('Can anyone hear me?');
    await playerPlay.getByRole('button', { name: 'Send' }).click();
    await playerPlay.getByLabel("Waiting For The GM's Computer").waitFor({ timeout: 15_000 });
    // Back.
    cloud.cut.delete(user);
    await chatOf(gmPlay).getByText('Can anyone hear me?').waitFor({ timeout: 30_000 });
    await chatOf(playerPlay).getByText('While you were away, the goblins regrouped.').waitFor({ timeout: 30_000 });
    await playerPlay.getByLabel('Reconnecting').waitFor({ state: 'detached', timeout: 15_000 });
    // Nothing of the cloud's could read any of it: the server holds sealed bytes only.
    const held = [...cloud.records.values()].flatMap((m) => [...m.values()]).map((r) => Buffer.from(r.sealed).toString('latin1')).join('') + JSON.stringify(cloud.wire);
    for (const s of ['Hello from afar', 'Psst: I trust nobody', 'Can anyone hear me', 'Garrick Stone', 'Goblin Road']) assert.ok(!held.includes(s), `${s} isn’t readable on the server`);
    assert.deepEqual(await focusedWindows(gm.app), []);
    assert.deepEqual(await focusedWindows(player.app), []);
  });

  test('the GM\'s Ballad closes: the player still sees the table, and that the GM isn\'t here', async () => {
    await gm.close();
    await playerPlay.getByLabel('GM Away').waitFor({ timeout: 45_000 });
    await playerPlay.getByRole('application').waitFor();
    assert.deepEqual(player.errors, []);
  });
});
