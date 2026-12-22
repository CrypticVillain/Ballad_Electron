/**
 * A campaign online (docs/shared-table.md, phase 2): two copies of Ballad on
 * this computer, a GM's and a player's (each its own profile, so its own data),
 * talking through a server this test starts (the cloud in memory over HTTP:
 * src/main/table/cloud/wire.ts; nothing real, nothing leaves the computer).
 * The GM puts The Sunken Lantern online and makes an invite link; the player
 * pastes it on Play's Home, sees whose campaign it is, joins, and is let in by
 * the GM's Ballad; then watches: the scene the GM shows, a chat line, live;
 * and when the GM's Ballad closes, that the GM isn't there. Every window stays
 * behind yours, as every test's do (app.ts).
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { FakeTableCloud } from '../src/main/table/cloud/fakeServer';
import { serveFakeCloud } from '../src/main/table/cloud/wire';
import { focusedWindows, launch, live, newWindow, section, type Launched } from './app';

describe('a campaign online: a GM and a player on two computers', () => {
  let served: Awaited<ReturnType<typeof serveFakeCloud>>;
  const cloud = new FakeTableCloud();
  let gm: Launched;
  let player: Launched;
  let gmPlay: Page;
  let playerPlay: Page;
  let link = '';
  const campaign = () => live<any>(gm.vault().worlds).find((w) => w.name === 'The Sunken Lantern');

  before(async () => {
    served = await serveFakeCloud(cloud);
    const env = { BALLAD_TABLE_SERVER: served.url };
    [gm, player] = await Promise.all([launch(undefined, false, { env }), launch(undefined, false, { profile: 'player', env })]);
  });
  after(async () => {
    await Promise.all([gm?.close(), player?.close()]);
    await served?.close();
  });

  test('the GM puts the campaign online and makes an invite link', async () => {
    await section(gm.win, 'Play');
    await gm.win.getByRole('button', { name: /^Players: The Sunken Lantern/ }).click();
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

  test('the player pastes it, sees whose campaign it is, joins, and the GM\'s Ballad lets them in', async () => {
    await section(player.win, 'Play');
    const join = player.win.getByRole('region', { name: 'Join A Table Online' });
    await join.getByRole('textbox', { name: 'Invite link' }).fill(link);
    await join.getByLabel('Invite').filter({ hasText: 'invites you to The Sunken Lantern' }).waitFor();
    await join.getByRole('button', { name: 'Join' }).click();
    // Let in by the GM's computer, without the GM doing anything: then it's one of theirs to play.
    const theirs = player.win.getByRole('region', { name: 'You’re A Player In' });
    await theirs.getByText(/You Play · online · GM:/).waitFor({ timeout: 30_000 });
    // The GM's campaign has them as a player now (by their name online).
    await gm.saved();
    assert.ok((campaign().tabletop.members ?? []).some((m: { online?: boolean }) => m.online), 'a player online in the campaign');
  });

  test('the player watches: the scene the GM shows, and a chat line, live', async () => {
    // The player's window first: waiting for the GM.
    await player.win.getByRole('region', { name: 'You’re A Player In' }).getByRole('button', { name: /^Open Play: The Sunken Lantern/ }).click();
    playerPlay = await newWindow(player);
    await playerPlay.getByRole('status', { name: 'Playing Online' }).waitFor();
    await playerPlay.getByText('Waiting For The GM').waitFor();
    // The GM opens Play, makes a scene and shows it.
    await gm.win.getByRole('region', { name: 'You Run' }).getByRole('button', { name: /^Open Play: The Sunken Lantern/ }).click();
    gmPlay = await newWindow(gm);
    await gmPlay.getByRole('complementary', { name: 'Scenes' }).waitFor();
    await gmPlay.getByRole('button', { name: 'New Scene' }).first().click();
    const dialog = gmPlay.getByRole('dialog', { name: 'New Scene' });
    await dialog.getByPlaceholder('The Drowned Crypt').fill('The Flooded Chapel');
    await dialog.locator('ul button').first().click();
    await dialog.getByRole('button', { name: 'Create Scene' }).click();
    await gmPlay.getByRole('button', { name: 'Show Scene' }).click();
    // The player's window shows it.
    await playerPlay.locator('header').getByText(/The Flooded Chapel/).waitFor({ timeout: 20_000 });
    // A chat line from the GM.
    await gmPlay.getByRole('button', { name: 'Chat' }).click();
    await gmPlay.getByRole('textbox', { name: 'Message' }).fill('Welcome to the chapel, adventurers.');
    await gmPlay.getByRole('button', { name: 'Send' }).click();
    await playerPlay.getByRole('button', { name: 'Chat' }).click();
    await playerPlay.getByRole('list', { name: 'Messages' }).getByText('Welcome to the chapel, adventurers.').waitFor({ timeout: 20_000 });
    // Watching: no way to write in the chat yet.
    assert.equal(await playerPlay.getByRole('textbox', { name: 'Message' }).count(), 0);
    await playerPlay.getByLabel('Watching').waitFor();
    // Nothing of the cloud's could read it: the server holds sealed bytes only.
    const held = [...cloud.records.values()].flatMap((m) => [...m.values()]).map((r) => Buffer.from(r.sealed).toString('latin1')).join('') + JSON.stringify(cloud.wire);
    assert.ok(!held.includes('Welcome to the chapel') && !held.includes('Flooded Chapel'));
    assert.deepEqual(await focusedWindows(gm.app), []);
    assert.deepEqual(await focusedWindows(player.app), []);
  });

  test('the GM\'s Ballad closes: the player still sees the table, and that the GM isn\'t here', async () => {
    await gm.close();
    await playerPlay.getByLabel('GM Away').waitFor({ timeout: 45_000 });
    await playerPlay.locator('header').getByText(/The Flooded Chapel/).waitFor();
    assert.deepEqual(player.errors, []);
  });
});
