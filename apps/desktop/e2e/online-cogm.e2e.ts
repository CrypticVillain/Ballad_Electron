/**
 * A Co-GM (docs/shared-table.md, "A Co-GM"): two copies of Ballad on this
 * computer, the GM's and a player's, talking through a server this test
 * starts (the cloud in memory over HTTP: nothing real, nothing leaves the
 * computer). The GM puts the demo game online, the player joins, and the GM
 * names them Co-GM in the Players card (told once what that means). The
 * player's Play window says they're a Co-GM. The GM's Ballad closes: after
 * the table's been quiet a while (BALLAD_TEST_QUIET_MS, shorter than the real
 * one), the player's computer runs the table by itself, and what the player
 * says is taken there. A Co-GM runs the table (docs/shared-table.md): while
 * the GM's Ballad is closed, a third copy of Ballad (a newcomer) comes with
 * the GM's invite link and the Co-GM's computer lets them in; the Co-GM moves
 * a creature with the GM's tools (a goblin: no player's to move). The GM's
 * Ballad starts again: it takes the table back by itself (Table Settings'
 * Take Over When The Table's Computer Drops, on), the same table, with the
 * player's line, the newcomer among its players and the goblin where the
 * Co-GM put it, all of which came through the table. Every window stays
 * behind yours (app.ts).
 *
 * Phase 9: before closing, the GM prepares a scene on a picture of their own
 * and shows it to nobody (it's put at the table for the Co-GM alone). With
 * the GM's Ballad closed, the Co-GM takes a creature off the map (Delete, as
 * the GM does) and shows that scene: their computer fetches the map nobody
 * was shown, puts it at the table for the players, and the newcomer's board
 * shows it. The GM's Ballad, back, has the scene shown and the creature gone.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { makeAccount, toBase64 } from '../src/shared/cloud/seal';
import { FakeTableCloud } from '../src/main/table/cloud/fakeServer';
import { serveFakeCloud } from '../src/main/table/cloud/wire';
import { focusedWindows, launch, live, newWindow, section, userDataDir, type Launched } from './app';
import { demoGame } from './demo-game';

/** A map of the GM's own (one of the Library's with more after its end: a PNG still, and not the Library's). */
const LIBRARY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/renderer/public/library');
const OWN = path.join(os.tmpdir(), `ballad-e2e-cogm-${process.pid}`);
function ownMap(): string {
  mkdirSync(OWN, { recursive: true });
  const map = path.join(OWN, 'The Old Mill.png');
  writeFileSync(map, Buffer.concat([readFileSync(path.join(LIBRARY, 'maps/5-room-river.png')), Buffer.from(`the GM's own map ${process.pid}`)]));
  return map;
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

describe('a Co-GM runs the table when the GM\'s computer closes, and the GM takes it back', () => {
  let served: Awaited<ReturnType<typeof serveFakeCloud>>;
  const cloud = new FakeTableCloud();
  let gm: Launched;
  let player: Launched;
  let late: Launched | null = null;
  let playerPlay: Page;
  let link = '';
  let env: Record<string, string> = {};
  let goblinsWere: { id: string; x: number }[] = [];
  let goblinWas: { id: string; x: number } = { id: '', x: 0 };
  /** The scene the GM prepared and showed nobody (its map a picture of their own), that picture's file, and the creature the Co-GM took off the map. */
  let mill: { id: string; image: string } = { id: '', image: '' };
  let millFile = '';
  let removed = '';
  const coGmUser = () => [...table().members].find(([, m]) => m.cogm)![0];
  /** The creatures on the scene the table shows (no player's to move), as the GM's vault has them (on disk). */
  const goblins = () => game.of('tokens').filter((x) => x.kind !== 'pc' && !(x.assignees ?? []).length && x.sceneId === game.demo().tabletop.live?.sceneId);
  const table = () => [...cloud.spaces.values()][0]!;
  let gmEnv: Record<string, string>;
  let gmUser = '';
  const game = demoGame(() => gm);
  const chatIn = (t: Launched, text: string) => live<any>(t.vault().tableLog ?? {}).some((e) => e.text === text);
  const referee = () => [...cloud.referees.values()][0];
  const bar = () => playerPlay.getByRole('status', { name: 'Playing Online' });
  /** Waits (up to 90 s) for something another copy of Ballad does. */
  const slowly = async (what: string, ok: () => boolean) => {
    for (let i = 0; i < 900; i++) {
      try {
        if (ok()) return;
      } catch {
        // half-written, or not there yet
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail(`never: ${what}`);
  };
  const say = async (text: string) => {
    const chat = playerPlay.getByRole('complementary', { name: 'Chat' });
    if (!(await chat.count())) await playerPlay.getByRole('button', { name: 'Chat', exact: true }).click();
    await playerPlay.getByRole('textbox', { name: 'Message' }).fill(text);
    await playerPlay.getByRole('button', { name: 'Send' }).click();
  };

  before(async () => {
    served = await serveFakeCloud(cloud);
    // The GM's made-up Monospace account, the same when their Ballad starts again.
    const { account, stored } = await makeAccount(randomUUID());
    gmUser = account.userId;
    const held = { userId: account.userId, accountKey: toBase64(account.accountKey), keyId: stored.keyId, publicKey: toBase64(stored.publicKey), sealedPrivate: toBase64(stored.sealedPrivate), signPublic: toBase64(stored.signing!.signPublic), sealedSign: toBase64(stored.signing!.sealedSign) };
    // (Quiet for 12 s, not 20 or 30: longer than "here" every 10 s.)
    env = { BALLAD_TABLE_SERVER: served.url, BALLAD_TEST_QUIET_MS: '12000' };
    gmEnv = { ...env, BALLAD_TEST_ACCOUNT: JSON.stringify(held) };
    [gm, player] = await Promise.all([launch(undefined, false, { env: gmEnv }), launch(undefined, false, { profile: 'cogm', env })]);
  });
  after(async () => {
    await Promise.all([gm?.close(), player?.close(), late?.close()]);
    await served?.close();
  });

  test('the GM puts the demo game online; the player joins and is let in', async () => {
    await section(gm.win, 'Play');
    await game.setUp();
    await gm.win.getByRole('button', { name: 'Players: Demo: The Goblin Road' }).click();
    const online = gm.win.getByRole('dialog', { name: /^Players/ }).getByLabel('Online', { exact: true });
    await online.getByRole('button', { name: 'Put Online' }).click();
    const field = online.getByRole('textbox', { name: 'Invite link' });
    await field.waitFor();
    link = await field.inputValue();
    await section(player.win, 'Play');
    const join = player.win.getByRole('region', { name: 'Join A Table Online' });
    await join.getByRole('textbox', { name: 'Invite link' }).fill(link);
    await join.getByLabel('Invite').filter({ hasText: 'invites you to Demo: The Goblin Road' }).waitFor();
    await join.getByRole('button', { name: 'Join Without One' }).click();
    await player.win.getByRole('region', { name: 'You’re A Player In' }).getByText(/You Play · online · GM:/).waitFor({ timeout: 30_000 });
  });

  test('the GM names the player Co-GM in the Players card, and is told what that means', async () => {
    const online = gm.win.getByRole('dialog', { name: /^Players/ }).getByLabel('Online', { exact: true });
    const make = online.getByRole('button', { name: /^Make .* Co-GM$/ });
    await make.waitFor({ timeout: 30_000 });
    await make.click();
    await gm.win.getByText(/A Co-GM sees everything you see/).waitFor();
    await online.getByRole('button', { name: /^Remove .* As Co-GM$/ }).waitFor();
    await slowly('the server says so', () => [...cloud.spaces.values()].some((x) => [...x.members.values()].some((m) => m.cogm)));
    await gm.win.keyboard.press('Escape');
  });

  test('the GM prepares a scene on a picture of their own and shows it to nobody: it\'s put at the table for the Co-GM alone', async () => {
    millFile = ownMap();
    await gm.app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, millFile);
    const before = new Set(cloud.files.keys());
    await gm.win.getByRole('button', { name: 'Open Play: Demo: The Goblin Road' }).click();
    const gmPlay = await newWindow(gm);
    gmPlay.setDefaultTimeout(15_000);
    await gmPlay.getByRole('application').waitFor();
    await gmPlay.getByRole('complementary', { name: 'Scenes' }).getByRole('button', { name: 'New Scene' }).first().click();
    const dialog = gmPlay.getByRole('dialog', { name: 'New Scene' });
    await dialog.getByRole('tab', { name: 'Your Picture' }).click();
    await dialog.getByRole('button', { name: 'Choose A Picture…' }).click();
    await dialog.locator('img').first().waitFor();
    await dialog.getByRole('textbox', { name: 'Name' }).fill('The Old Mill');
    await dialog.getByRole('button', { name: 'Create Scene' }).click();
    await dialog.waitFor({ state: 'detached' });
    await gm.saved();
    const made = game.of('playScenes').find((x) => x.name === 'The Old Mill');
    assert.ok(made?.image, 'a scene on the GM\'s own picture');
    mill = { id: made.id, image: made.image };
    assert.notEqual(game.demo().tabletop.live?.sceneId, mill.id, 'shown to nobody');
    // The file goes to the table sealed, in the Co-GM's own folder there: never where a player reads.
    const added = () => [...cloud.files.keys()].filter((k) => !before.has(k));
    await slowly('the map at the table for the Co-GM', () => added().some((k) => k.split('/')[1] === coGmUser()));
    assert.equal(added().some((k) => k.split('/')[1] === 'table'), false, 'nothing where a player reads');
    // (And where it is, with the table's records: written a moment after.)
    await gm.win.waitForTimeout(2000);
  });

  test('the player\'s Play window says they\'re a Co-GM', async () => {
    await player.win.getByRole('region', { name: 'You’re A Player In' }).getByRole('button', { name: /^Open Play: Demo: The Goblin Road/ }).click();
    playerPlay = await newWindow(player);
    playerPlay.setDefaultTimeout(30_000);
    await bar().getByLabel('Co-GM', { exact: true }).waitFor({ timeout: 60_000 });
    assert.equal(referee()?.user, gmUser, 'the GM\'s computer runs the table');
  });

  test('the GM\'s Ballad closes: the Co-GM\'s computer runs the table by itself, and takes the player\'s line', async () => {
    // (A goblin on the road, as the GM's vault has it before their Ballad closes: closing takes its data with it, as if
    // the GM came back on another computer.)
    await gm.saved();
    goblinsWere = goblins().map((g) => ({ id: g.id, x: g.x }));
    assert.ok(goblinsWere.length > 0, 'creatures on the road');
    await gm.close();
    await bar().getByLabel('Your Computer Runs This Table').waitFor({ timeout: 90_000 });
    assert.notEqual(referee()?.user, gmUser);
    await say('I have the table.');
    await playerPlay.getByRole('complementary', { name: 'Chat' }).getByRole('list', { name: 'Messages' }).getByText('I have the table.').waitFor();
  });

  test('a newcomer comes with the GM\'s invite link while the GM\'s Ballad is closed: the Co-GM\'s computer lets them in', async () => {
    late = await launch(undefined, false, { profile: 'cogm-late', env });
    await section(late.win, 'Play');
    const join = late.win.getByRole('region', { name: 'Join A Table Online' });
    await join.getByRole('textbox', { name: 'Invite link' }).fill(link);
    await join.getByLabel('Invite').filter({ hasText: 'invites you to Demo: The Goblin Road' }).waitFor();
    await join.getByRole('button', { name: 'Join Without One' }).click();
    // Let in by the Co-GM's computer (the GM's is closed): a player at the table, who sees the campaign.
    await late.win.getByRole('region', { name: 'You’re A Player In' }).getByText(/You Play · online · GM:/).waitFor({ timeout: 90_000 });
    assert.notEqual(referee()?.user, gmUser, 'the Co-GM\'s computer runs the table');
    assert.equal([...table().members.values()].filter((m) => m.role === 'player' && m.admitted).length, 2, 'two players let in');
    // The Co-GM's bar shows them at the table.
    await bar().getByRole('list', { name: 'At The Table' }).locator('li').nth(2).waitFor({ timeout: 60_000 });
  });

  test('the Co-GM moves a creature with the GM\'s tools: their computer, running the table, takes it', async () => {
    await playerPlay.locator(`[data-token="${goblinsWere[0]!.id}"]`).waitFor({ timeout: 60_000 });
    // (The chat's panel is open over that side of the board: closed first, and it's reachable.)
    if (await playerPlay.getByRole('complementary', { name: 'Chat' }).count()) await playerPlay.getByRole('button', { name: 'Chat', exact: true }).click();
    await playerPlay.getByRole('complementary', { name: 'Chat' }).waitFor({ state: 'detached' });
    let free: string | null = null;
    for (let i = 0; i < 50 && !free; i++) {
      await playerPlay.waitForTimeout(100);
      free = await playerPlay.evaluate((ids) => {
        for (const id of ids) {
          const el = document.querySelector(`[data-token="${id}"]`);
          const r = el?.getBoundingClientRect();
          // (On the part of the board that's in view, with room to its left.)
          if (el && r && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) && r.x - r.width * 2.5 > 260) return id;
        }
        return null;
      }, goblinsWere.map((g) => g.id));
    }
    assert.ok(free, `a creature the Co-GM can reach, of ${goblinsWere.length}`);
    goblinWas = goblinsWere.find((g) => g.id === free)!;
    const token = playerPlay.locator(`[data-token="${goblinWas.id}"]`);
    const box = (await token.boundingBox())!;
    await playerPlay.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await playerPlay.mouse.down();
    await playerPlay.mouse.move(box.x - box.width * 2, box.y + box.height / 2, { steps: 8 });
    await playerPlay.mouse.up();
    // Taken (nothing waits for a GM's computer), and it stays where the Co-GM put it: nothing puts it back.
    await slowly('a verdict for the move', () => cloud.wire.filter((w) => w.event === 'view').length > 0);
    await playerPlay.waitForTimeout(2500);
    const after = (await token.boundingBox())!;
    assert.ok(after.x < box.x - box.width, `the goblin moved, and stayed (${box.x} → ${after.x})`);
    await bar().getByLabel('Waiting For The GM\'s Computer').waitFor({ state: 'detached', timeout: 30_000 });
  });

  test('the Co-GM takes a creature off the map, as the GM does: their computer, running the table, takes it', async () => {
    const others = goblinsWere.filter((g) => g.id !== goblinWas.id).map((g) => g.id);
    let victim: string | null = null;
    for (let i = 0; i < 50 && !victim; i++) {
      await playerPlay.waitForTimeout(100);
      victim = await playerPlay.evaluate((ids) => {
        for (const id of ids) {
          const el = document.querySelector(`[data-token="${id}"]`);
          const r = el?.getBoundingClientRect();
          if (el && r && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return id;
        }
        return null;
      }, others);
    }
    assert.ok(victim, `another creature the Co-GM can reach, of ${others.length}`);
    removed = victim;
    const token = playerPlay.locator(`[data-token="${removed}"]`);
    await token.click();
    await playerPlay.keyboard.press('Delete');
    await playerPlay.getByText('Token Removed').first().waitFor();
    await token.waitFor({ state: 'detached' });
    // Taken, and it stays gone: nothing puts it back.
    await playerPlay.waitForTimeout(2500);
    assert.equal(await token.count(), 0);
    await bar().getByLabel('Waiting For The GM\'s Computer').waitFor({ state: 'detached', timeout: 30_000 });
  });

  test('the Co-GM shows the scene nobody was shown: their computer fetches its map, puts it at the table, and the newcomer sees it', async () => {
    const before = new Set(cloud.files.keys());
    const toggle = playerPlay.getByRole('button', { name: 'Show The Scenes' });
    if ((await toggle.count()) && (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    await playerPlay.getByRole('button', { name: 'Show The Old Mill', exact: true }).click();
    // The Co-GM's computer puts the map at the table for the players (the GM's is closed: it's the only one that can).
    await slowly('the map at the table for the players', () => [...cloud.files.keys()].some((k) => !before.has(k) && k.split('/')[1] === 'table'));
    assert.notEqual(referee()?.user, gmUser);
    // The newcomer's board shows it, and their computer keeps it: the GM's picture, byte for byte.
    await late!.win.getByRole('region', { name: 'You’re A Player In' }).getByRole('button', { name: /^Open Play: Demo: The Goblin Road/ }).click();
    const latePlay = await newWindow(late!);
    latePlay.setDefaultTimeout(30_000);
    await latePlay.waitForFunction((f) => [...document.querySelectorAll('[role="application"] img')].some((i) => (i as HTMLImageElement).src.includes(f) && (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 100), mill.image, { timeout: 60_000 });
    const kept = findFile(userDataDir('cogm-late'), mill.image);
    assert.equal(kept.length, 1);
    assert.match(kept[0]!, /tables[\\/][0-9a-f-]{36}[\\/]maps/);
    assert.deepEqual(readFileSync(kept[0]!), readFileSync(millFile));
    assert.equal(await latePlay.getByRole('status', { name: /Couldn’t Load/ }).count(), 0);
  });

  test('the GM\'s Ballad starts again: it takes the same table back by itself, with what the Co-GM\'s computer did', async () => {
    gm = await launch(undefined, true, { env: gmEnv });
    await slowly('the GM runs the table again', () => referee()?.user === gmUser);
    await slowly('the Co-GM’s line, through the table', () => chatIn(gm, 'I have the table.'));
    // The same table: the newcomer the Co-GM's computer let in is among the campaign's players, still let in, with the
    // same key (nobody had to go); the goblin is where the Co-GM put it.
    await slowly('the newcomer in the GM’s campaign', () => (game.demo().tabletop.members ?? []).filter((m: { online?: boolean }) => m.online).length === 2);
    assert.ok(goblinWas.id, 'the Co-GM moved a goblin');
    await slowly('the goblin where the Co-GM put it', () => game.of('tokens').find((x) => x.id === goblinWas.id).x < goblinWas.x);
    // The scene the Co-GM showed is the one the table sees, and the creature they took off the map is off it.
    await slowly('the scene the Co-GM showed', () => game.demo().tabletop.live?.sceneId === mill.id);
    assert.ok(removed, 'the Co-GM took a creature off the map');
    await slowly('the creature off the map', () => !game.of('tokens').some((x) => x.id === removed));
    assert.ok(game.of('tokens').some((x) => x.id === goblinWas.id), 'and only that one');
    assert.equal(cloud.spaces.size, 1, 'one table, the same');
    assert.equal(table().epoch, 1, 'with the key it had');
    assert.equal([...table().members.values()].filter((m) => m.role === 'player' && m.admitted).length, 2);
    await bar().getByLabel('Co-GM', { exact: true }).waitFor({ timeout: 60_000 });
    await late!.win.getByRole('region', { name: 'You’re A Player In' }).getByText(/You Play · online · GM:/).waitFor({ timeout: 30_000 });
  });

  test('Co-GMs Can Remove Players: off, the Co-GM is offered no Remove; the GM turns it on, and the Co-GM takes the newcomer off the table', async () => {
    const offered = bar().getByRole('button', { name: /^Remove .* From The Table$/ });
    assert.equal(await offered.count(), 0, 'off, as it starts: no Remove beside anybody');
    // The GM turns it on in Table Settings (their Play window).
    await section(gm.win, 'Play');
    await gm.win.getByRole('button', { name: 'Open Play: Demo: The Goblin Road' }).click();
    const gmPlay = await newWindow(gm);
    gmPlay.setDefaultTimeout(15_000);
    await gmPlay.getByRole('application').waitFor();
    await gmPlay.getByRole('button', { name: 'Table Settings' }).click();
    const settings = gmPlay.getByRole('dialog', { name: /Table Settings/ });
    await settings.getByRole('switch', { name: 'Co-GMs Can Remove Players' }).click();
    await gm.saved();
    await slowly('the server is told Co-GMs may', () => table().cogmRemoves === true);
    await gmPlay.keyboard.press('Escape');
    // The Co-GM's bar offers Remove beside the newcomer alone: never beside the GM, never beside themself.
    await offered.first().waitFor({ timeout: 60_000 });
    assert.equal(await offered.count(), 1);
    assert.equal(table().epoch, 1);
    // Asked twice: the second click does it.
    await offered.first().click();
    assert.equal([...table().members.values()].filter((m) => m.role === 'player' && m.admitted).length, 2, 'one click takes nobody off');
    await bar().getByRole('button', { name: /^Confirm Removing / }).click();
    await slowly('the newcomer off the table', () => [...table().members.values()].filter((m) => m.role === 'player' && m.admitted).length === 1);
    await slowly('the table given a new key', () => table().epoch === 2);
    await slowly('and out of the GM’s campaign', () => (game.demo().tabletop.members ?? []).filter((m: { online?: boolean }) => m.online).length === 1);
    // The Co-GM is still at the table, with the new key; nobody is left to remove.
    await bar().getByLabel('Co-GM', { exact: true }).waitFor({ timeout: 60_000 });
    await offered.first().waitFor({ state: 'detached', timeout: 60_000 });
  });

  test('the GM names the Co-GM no longer: Replace Invite Links is offered, not done; taken, the old link stops working and a new one is ready', async () => {
    await gm.win.getByRole('button', { name: 'Players: Demo: The Goblin Road' }).click();
    const online = gm.win.getByRole('dialog', { name: /^Players/ }).getByLabel('Online', { exact: true });
    await online.getByRole('button', { name: /^Remove .* As Co-GM$/ }).click();
    const offer = online.getByRole('alert', { name: 'Old Invite Links' });
    await offer.waitFor({ timeout: 30_000 });
    await slowly('the server says no Co-GM', () => ![...table().members.values()].some((m) => m.cogm));
    const before = cloud.invites.size;
    assert.ok(before >= 1, 'offered, not done: the links are as they were');
    await offer.getByRole('button', { name: 'Replace Invite Links' }).click();
    await offer.waitFor({ state: 'detached', timeout: 30_000 });
    const field = online.getByRole('textbox', { name: 'Invite link' });
    await field.waitFor();
    const fresh = await field.inputValue();
    assert.notEqual(fresh, link, 'a new link, ready to copy');
    assert.equal(cloud.invites.size, 1, 'the old ones are gone from the server');
    // The newcomer taken off the table tries the old link: it has stopped working; the new one invites them.
    const join = late!.win.getByRole('region', { name: 'Join A Table Online' });
    await join.getByRole('textbox', { name: 'Invite link' }).fill(link);
    await late!.win.getByText(/stopped working/).first().waitFor({ timeout: 30_000 });
    await join.getByRole('textbox', { name: 'Invite link' }).fill(fresh);
    await join.getByLabel('Invite').filter({ hasText: 'invites you to Demo: The Goblin Road' }).waitFor({ timeout: 30_000 });
  });

  test('no window took the focus', async () => {
    for (const t of [gm, player, late!]) assert.deepEqual(await focusedWindows(t.app), []);
  });
});
