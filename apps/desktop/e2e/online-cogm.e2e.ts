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
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { makeAccount, toBase64 } from '../src/shared/cloud/seal';
import { FakeTableCloud } from '../src/main/table/cloud/fakeServer';
import { serveFakeCloud } from '../src/main/table/cloud/wire';
import { focusedWindows, launch, live, newWindow, section, type Launched } from './app';
import { demoGame } from './demo-game';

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

  test('the GM\'s Ballad starts again: it takes the same table back by itself, with what the Co-GM\'s computer did', async () => {
    gm = await launch(undefined, true, { env: gmEnv });
    await slowly('the GM runs the table again', () => referee()?.user === gmUser);
    await slowly('the Co-GM’s line, through the table', () => chatIn(gm, 'I have the table.'));
    // The same table: the newcomer the Co-GM's computer let in is among the campaign's players, still let in, with the
    // same key (nobody had to go); the goblin is where the Co-GM put it.
    await slowly('the newcomer in the GM’s campaign', () => (game.demo().tabletop.members ?? []).filter((m: { online?: boolean }) => m.online).length === 2);
    assert.ok(goblinWas.id, 'the Co-GM moved a goblin');
    await slowly('the goblin where the Co-GM put it', () => game.of('tokens').find((x) => x.id === goblinWas.id).x < goblinWas.x);
    assert.equal(cloud.spaces.size, 1, 'one table, the same');
    assert.equal(table().epoch, 1, 'with the key it had');
    assert.equal([...table().members.values()].filter((m) => m.role === 'player' && m.admitted).length, 2);
    await bar().getByLabel('Co-GM', { exact: true }).waitFor({ timeout: 60_000 });
    await late!.win.getByRole('region', { name: 'You’re A Player In' }).getByText(/You Play · online · GM:/).waitFor({ timeout: 30_000 });
  });

  test('no window took the focus', async () => {
    for (const t of [gm, player, late!]) assert.deepEqual(await focusedWindows(t.app), []);
  });
});
