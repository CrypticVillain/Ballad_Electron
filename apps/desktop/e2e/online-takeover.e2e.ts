/**
 * The GM on two computers (docs/shared-table.md, phase 6): three copies of
 * Ballad on this computer, the GM's laptop and desktop (two profiles signed
 * in to the same made-up Monospace account) and a player's, talking through a
 * server this test starts (the cloud in memory over HTTP: nothing real,
 * nothing leaves the computer). The laptop puts the demo game online; the
 * player joins. The desktop, started after, has the campaign through the
 * account and waits; Play opened there takes the table over: the laptop's
 * Play window says another computer of the GM's runs the table, changes
 * nothing, and offers Take Over. The player's chat goes to whichever runs it;
 * Take Over on the laptop takes it back. Every window stays behind yours
 * (app.ts).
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

describe('the GM on two computers: one runs the table, the other takes it over', () => {
  let served: Awaited<ReturnType<typeof serveFakeCloud>>;
  const cloud = new FakeTableCloud();
  let laptop: Launched;
  let desktop: Launched;
  let player: Launched;
  let laptopPlay: Page;
  let desktopPlay: Page;
  let playerPlay: Page;
  let gmEnv: Record<string, string>;
  let link = '';
  const game = demoGame(() => laptop);
  const { until } = game;
  const demoIn = (t: Launched) => live<any>(t.vault().worlds ?? {}).find((w) => w.name === 'Demo: The Goblin Road');
  const chatIn = (t: Launched, text: string) => live<any>(t.vault().tableLog ?? {}).some((e) => e.text === text);
  const referee = () => [...cloud.referees.values()][0];
  const standby = (page: Page) => page.getByRole('status', { name: 'Playing Online' }).getByLabel('Another Computer Runs This Table');
  /** Waits (up to 90 s) for something another copy of Ballad does (the campaign coming through the account takes a while). */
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
    // One Monospace account for the GM's two computers: both have its key.
    const { account, stored } = await makeAccount(randomUUID());
    const gm = { userId: account.userId, accountKey: toBase64(account.accountKey), keyId: stored.keyId, publicKey: toBase64(stored.publicKey), sealedPrivate: toBase64(stored.sealedPrivate), signPublic: toBase64(stored.signing!.signPublic), sealedSign: toBase64(stored.signing!.sealedSign) };
    const env = { BALLAD_TABLE_SERVER: served.url };
    gmEnv = { ...env, BALLAD_TEST_ACCOUNT: JSON.stringify(gm) };
    [laptop, player] = await Promise.all([launch(undefined, false, { env: gmEnv }), launch(undefined, false, { profile: 'player', env })]);
  });
  after(async () => {
    await Promise.all([laptop?.close(), desktop?.close(), player?.close()]);
    await served?.close();
  });

  test('the laptop puts the demo game online; the player joins and is let in', async () => {
    await section(laptop.win, 'Play');
    await game.setUp();
    await laptop.win.getByRole('button', { name: 'Players: Demo: The Goblin Road' }).click();
    const online = laptop.win.getByRole('dialog', { name: /^Players/ }).getByLabel('Online', { exact: true });
    await online.getByRole('button', { name: 'Put Online' }).click();
    const field = online.getByRole('textbox', { name: 'Invite link' });
    await field.waitFor();
    link = await field.inputValue();
    await laptop.win.keyboard.press('Escape');
    await section(player.win, 'Play');
    const join = player.win.getByRole('region', { name: 'Join A Table Online' });
    await join.getByRole('textbox', { name: 'Invite link' }).fill(link);
    await join.getByLabel('Invite').filter({ hasText: 'invites you to Demo: The Goblin Road' }).waitFor();
    await join.getByRole('button', { name: 'Join Without One' }).click();
    await player.win.getByRole('region', { name: 'You’re A Player In' }).getByText(/You Play · online · GM:/).waitFor({ timeout: 30_000 });
    assert.equal(referee()?.term, 1, 'the laptop runs the table');
  });

  test('both at the table: the laptop\'s Play window and the player\'s', async () => {
    await laptop.win.getByRole('button', { name: 'Open Play: Demo: The Goblin Road' }).click();
    laptopPlay = await newWindow(laptop);
    laptopPlay.setDefaultTimeout(20_000);
    await laptopPlay.getByRole('application').waitFor();
    await player.win.getByRole('region', { name: 'You’re A Player In' }).getByRole('button', { name: /^Open Play: Demo: The Goblin Road/ }).click();
    playerPlay = await newWindow(player);
    playerPlay.setDefaultTimeout(30_000);
    await playerPlay.getByRole('status', { name: 'Playing Online' }).waitFor();
    await say('Hello, laptop!');
    await until('the laptop takes the player’s line', () => chatIn(laptop, 'Hello, laptop!'));
  });

  test('the desktop, started after, has the campaign through the account; Play opened there takes the table over, and the laptop stands by', async () => {
    desktop = await launch(undefined, false, { profile: 'gm-desktop', env: gmEnv });
    await slowly('the campaign on the desktop', () => Boolean(demoIn(desktop)));
    await section(desktop.win, 'Play');
    const open = desktop.win.getByRole('button', { name: 'Open Play: Demo: The Goblin Road' });
    await open.waitFor({ timeout: 30_000 });
    // (Its Ballad found the table on the server, and waits: the laptop runs it until Play opens here.)
    await slowly('the desktop waiting at the table', () => cloud.calls.filter((c) => c.endsWith(' referee')).length >= 2);
    assert.equal(referee()!.term, 1);
    await open.click();
    desktopPlay = await newWindow(desktop);
    desktopPlay.setDefaultTimeout(30_000);
    await desktopPlay.getByRole('application').waitFor();
    await slowly('the desktop runs the table', () => referee()!.term === 2);
    // The laptop's Play window: another computer of the GM's runs the table now; Take Over.
    await standby(laptopPlay).waitFor({ timeout: 30_000 });
    await laptopPlay.getByRole('status', { name: 'Playing Online' }).getByRole('button', { name: 'Take Over' }).waitFor();
    assert.equal(await standby(desktopPlay).count(), 0);
    // What the player says goes to the desktop, which runs the table.
    await say('Hello, desktop!');
    await slowly('the desktop takes the player’s line', () => chatIn(desktop, 'Hello, desktop!'));
    const chat = desktopPlay.getByRole('complementary', { name: 'Chat' });
    if (!(await chat.count())) await desktopPlay.getByRole('button', { name: 'Chat', exact: true }).click();
    await chat.getByRole('list', { name: 'Messages' }).getByText('Hello, desktop!').waitFor();
  });

  test('Take Over on the laptop: it runs the table again, the desktop stands by, and the player\'s next line goes to the laptop', async () => {
    await laptopPlay.getByRole('status', { name: 'Playing Online' }).getByRole('button', { name: 'Take Over' }).click();
    await slowly('the laptop runs the table again', () => referee()!.term === 3);
    await standby(laptopPlay).waitFor({ state: 'detached' });
    await standby(desktopPlay).waitFor({ timeout: 30_000 });
    await say('Back to the laptop!');
    await slowly('the laptop takes the player’s line', () => chatIn(laptop, 'Back to the laptop!'));
  });

  test('no window took the focus', async () => {
    for (const t of [laptop, desktop, player]) assert.deepEqual(await focusedWindows(t.app), []);
  });

  test('the player quits Ballad: it says so as it goes, and the GM’s bar shows them away at once (not after 75 s of silence)', async () => {
    const bar = laptopPlay.getByRole('status', { name: 'Playing Online' });
    await bar.locator('li[data-here="yes"]').nth(1).waitFor({ timeout: 45_000 });
    assert.equal(await bar.locator('li[data-here="no"]').count(), 0, 'the GM and the player, both here');
    // (A real quit, as closing Ballad is: not the test's usual hard exit, which says nothing, like a crash.)
    const gone = new Promise<void>((resolve) => player.app.process().once('exit', () => resolve()));
    await player.app.evaluate(({ app }) => app.quit()).catch(() => {});
    await bar.locator('li[data-here="no"]').waitFor({ timeout: 10_000 });
    await gone;
  });

  test('the laptop crashes: it says nothing, and the desktop’s bar has the table back within half a minute, not minutes', async () => {
    const term = referee()!.term;
    // (Killed, as a crash or a pulled plug is: only the server can tell it's gone.)
    const gone = new Promise<void>((resolve) => laptop.app.process().once('exit', () => resolve()));
    process.kill(await laptop.app.evaluate(() => process.pid), 'SIGKILL');
    await gone;
    await slowly('the desktop runs the table', () => referee()!.term === term + 1);
    await standby(desktopPlay).waitFor({ state: 'detached' });
  });
});
