/**
 * A Co-GM (docs/shared-table.md, "A Co-GM"): two copies of Ballad on this
 * computer, the GM's and a player's, talking through a server this test
 * starts (the cloud in memory over HTTP: nothing real, nothing leaves the
 * computer). The GM puts the demo game online, the player joins, and the GM
 * names them Co-GM in the Players card (told once what that means). The
 * player's Play window says they're a Co-GM. The GM's Ballad closes: after
 * the table's been quiet a while (BALLAD_TEST_QUIET_MS, shorter than the real
 * one), the player's computer runs the table by itself, and what the player
 * says is taken there. The GM's Ballad starts again: it takes the table back
 * by itself (Table Settings' Take Over When The Table's Computer Drops, on),
 * with the player's line, which came through the table. Every window stays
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
  let playerPlay: Page;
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
    const env = { BALLAD_TABLE_SERVER: served.url, BALLAD_TEST_QUIET_MS: '12000' };
    gmEnv = { ...env, BALLAD_TEST_ACCOUNT: JSON.stringify(held) };
    [gm, player] = await Promise.all([launch(undefined, false, { env: gmEnv }), launch(undefined, false, { profile: 'cogm', env })]);
  });
  after(async () => {
    await Promise.all([gm?.close(), player?.close()]);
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
    const link = await field.inputValue();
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
    await gm.close();
    await bar().getByLabel('Your Computer Runs This Table').waitFor({ timeout: 90_000 });
    assert.notEqual(referee()?.user, gmUser);
    await say('I have the table.');
    await playerPlay.getByRole('complementary', { name: 'Chat' }).getByRole('list', { name: 'Messages' }).getByText('I have the table.').waitFor();
  });

  test('the GM\'s Ballad starts again: it takes the table back by itself, with the line the Co-GM\'s computer took', async () => {
    gm = await launch(undefined, true, { env: gmEnv });
    await slowly('the GM runs the table again', () => referee()?.user === gmUser);
    await slowly('the Co-GM’s line, through the table', () => chatIn(gm, 'I have the table.'));
    await bar().getByLabel('Co-GM', { exact: true }).waitFor({ timeout: 60_000 });
  });

  test('no window took the focus', async () => {
    for (const t of [gm, player]) assert.deepEqual(await focusedWindows(t.app), []);
  });
});
