/**
 * Characters across computers (docs/shared-table.md, phase 5): three copies
 * of Ballad on this computer, a GM's and one player's two "computers" (two
 * profiles signed in to the same made-up Monospace account), talking through
 * a server this test starts (the cloud in memory over HTTP: nothing real,
 * nothing leaves the computer). The player's laptop has Sable, a character of
 * their own with a portrait; it joins the GM's campaign online with the
 * invite link, bringing Sable. Their desktop, started after, has Sable (and her
 * portrait) through the account, and sits at the same table; on the desktop
 * the player hurts Sable on her sheet, and the laptop sees it. The GM damages
 * Sable on the party's sheet: the player's own Sable shows it, on both
 * computers. Phase 6: Sable's portrait, the player's own, reaches the GM's
 * computer too (sealed, through the player's folder at the table), and goes
 * on to the table from there. Every window stays behind yours (app.ts).
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeAccount, toBase64 } from '../src/shared/cloud/seal';
import { FakeTableCloud } from '../src/main/table/cloud/fakeServer';
import { serveFakeCloud } from '../src/main/table/cloud/wire';
import { choose, focusedWindows, go, launch, live, openWorldMenu, role, section, userDataDir, type Launched } from './app';
import { demoGame } from './demo-game';

const LIBRARY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/renderer/public/library');
/** Sable's portrait: a picture of the player's own (a PNG with more after its end is still one). */
const PORTRAIT = `${randomUUID()}.png`;
const portraitBytes = () => Buffer.concat([readFileSync(path.join(LIBRARY, 'maps/5-room-river.png')), Buffer.from(`Sable's portrait ${process.pid}`)]);

describe('characters across computers: a player\'s laptop and desktop, and the GM\'s', () => {
  let served: Awaited<ReturnType<typeof serveFakeCloud>>;
  const cloud = new FakeTableCloud();
  let gm: Launched;
  let laptop: Launched;
  let desktop: Launched;
  let env: Record<string, string>;
  let link = '';
  const game = demoGame(() => gm);
  const { demo } = game;
  const sableIn = (t: Launched) => live<any>(t.vault().pcs ?? {}).find((p) => p.name === 'Sable Quill');
  const sableOfGm = () => sableIn(gm);
  /** Waits (up to 40 s) for something another copy of Ballad does. */
  const until = async (what: string, ok: () => boolean) => {
    for (let i = 0; i < 400; i++) {
      try {
        if (ok()) return;
      } catch {
        // half-written, or not there yet
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail(`never: ${what}`);
  };

  before(async () => {
    served = await serveFakeCloud(cloud);
    // One Monospace account for the player's two computers: both have its key.
    const { account, stored } = await makeAccount(randomUUID());
    const player = { userId: account.userId, accountKey: toBase64(account.accountKey), keyId: stored.keyId, publicKey: toBase64(stored.publicKey), sealedPrivate: toBase64(stored.sealedPrivate), signPublic: toBase64(stored.signing!.signPublic), sealedSign: toBase64(stored.signing!.sealedSign) };
    env = { BALLAD_TABLE_SERVER: served.url };
    const playerEnv = { ...env, BALLAD_TEST_ACCOUNT: JSON.stringify(player) };
    // The laptop: its first run's sample, with Sable, a character of the player's own in no campaign, and her portrait.
    const first = await launch(undefined, false, { profile: 'laptop', env: playerEnv });
    const vault = first.vault();
    await first.close();
    // (The sample's own character in no campaign, Wren Ashdown, made into Sable: every copy's sample has a Wren.)
    const sample = Object.values<any>(vault.pcs).find((p) => p.name === 'Wren Ashdown' && !p.worldId);
    delete vault.pcs[sample.id];
    const id = randomUUID();
    vault.pcs[id] = { ...sample, id, name: 'Sable Quill', worldId: null, mine: true, image: PORTRAIT, sample: undefined };
    mkdirSync(path.join(userDataDir('laptop'), 'vault', 'maps'), { recursive: true });
    writeFileSync(path.join(userDataDir('laptop'), 'vault', 'maps', PORTRAIT), portraitBytes());
    [gm, laptop] = await Promise.all([launch(undefined, false, { env }), launch(vault, true, { profile: 'laptop', env: playerEnv })]);
    env = playerEnv;
  });
  after(async () => {
    await Promise.all([gm?.close(), laptop?.close(), desktop?.close()]);
    await served?.close();
  });

  test('the GM puts the demo game online and makes an invite link', async () => {
    await section(gm.win, 'Play');
    await game.setUp();
    await gm.win.getByRole('button', { name: 'Players: Demo: The Goblin Road' }).click();
    const online = gm.win.getByRole('dialog', { name: /^Players/ }).getByLabel('Online', { exact: true });
    await online.getByRole('button', { name: 'Put Online' }).click();
    const field = online.getByRole('textbox', { name: 'Invite link' });
    await field.waitFor();
    link = await field.inputValue();
    await gm.win.keyboard.press('Escape');
  });

  test('on the laptop, the player joins bringing Sable: the GM\'s party has her, and her portrait went to the account sealed', async () => {
    await section(laptop.win, 'Play');
    const join = laptop.win.getByRole('region', { name: 'Join A Table Online' });
    await join.getByRole('textbox', { name: 'Invite link' }).fill(link);
    await join.getByLabel('Invite').filter({ hasText: 'invites you to Demo: The Goblin Road' }).waitFor();
    // Only Sable is free to bring (the sample's other characters are in its campaign): she's the one offered.
    await join.getByRole('combobox', { name: 'Your character' }).filter({ hasText: 'Sable Quill' }).waitFor();
    await join.getByRole('button', { name: 'Bring A Character' }).click();
    // Let in by the GM's Ballad, then Sable goes into the campaign, and so into the GM's party.
    await laptop.win.getByRole('region', { name: 'You’re A Player In' }).getByText(/You Play · online · GM:/).waitFor({ timeout: 30_000 });
    await until('Sable in the GM’s party', () => sableOfGm()?.worldId === demo().id);
    assert.equal(sableOfGm().mine, false, 'the GM’s copy');
    await until('Sable in the campaign on the laptop', () => sableIn(laptop).worldId === demo().id);
    // Her portrait, in the account: sealed (the bytes aren't there as they are).
    await until('the portrait in the account', () => [...(cloud.ownFiles.values() ?? [])].some((m) => m.size > 0));
    const sealed = [...cloud.ownFiles.values()].flatMap((m) => [...m.values()]);
    assert.ok(!sealed.some((b) => Buffer.from(b).includes(Buffer.from(`Sable's portrait ${process.pid}`))));
  });

  test('Sable\'s portrait reaches the GM\'s computer, sealed on the way, and goes on to the table as the GM\'s own files do', async () => {
    const atGm = path.join(userDataDir(), 'vault', 'maps', PORTRAIT);
    await until('the portrait on the GM’s computer', () => existsSync(atGm) && readFileSync(atGm).equals(portraitBytes()));
    // At the table it's sealed (for the table now, from the GM's computer), never as it is.
    await until('the portrait at the table', () => [...cloud.files.keys()].some((k) => k.includes('/table/')));
    assert.ok(![...cloud.files.values()].some((b) => Buffer.from(b).includes(Buffer.from(`Sable's portrait ${process.pid}`))));
    assert.ok(cloud.calls.some((c) => c.endsWith(' putFile') && !c.startsWith(String([...cloud.spaces.values()][0]!.owner))), 'the player’s computer put it at the table for the GM’s');
  });

  test('the desktop, started after, has Sable and her portrait through the account, and sits at the same table', async () => {
    desktop = await launch(undefined, false, { profile: 'desktop', env });
    await until('Sable on the desktop', () => sableIn(desktop)?.worldId === demo().id);
    const kept = path.join(userDataDir('desktop'), 'vault', 'maps', PORTRAIT);
    await until('her portrait on the desktop', () => existsSync(kept) && readFileSync(kept).equals(portraitBytes()));
    await section(desktop.win, 'Play');
    await desktop.win.getByRole('region', { name: 'You’re A Player In' }).getByText(/You Play · online · GM:/).waitFor({ timeout: 30_000 });
  });

  test('on the desktop the player hurts Sable on her sheet: the GM\'s copy and the laptop show it', async () => {
    const before = sableIn(desktop).hp.current;
    await section(desktop.win, 'Tabletop');
    await role(desktop.win, 'player');
    await go(desktop.win, '/');
    await choose(desktop.win, 'The character you play', 'Sable Quill');
    const main = desktop.win.locator('main');
    await main.getByRole('spinbutton', { name: 'Amount' }).fill('3');
    await main.getByRole('button', { name: 'Damage', exact: true }).click();
    await desktop.saved();
    assert.equal(sableIn(desktop).hp.current, before - 3);
    await until('the GM’s copy hurt', () => sableOfGm().hp.current === before - 3);
    await until('the laptop’s Sable hurt', () => sableIn(laptop).hp.current === before - 3);
  });

  test('the GM damages Sable on the party\'s sheet: the player\'s own Sable shows it, on both computers', async () => {
    const before = sableOfGm().hp.current;
    await section(gm.win, 'Tabletop');
    await openWorldMenu(gm.win);
    await gm.win.getByRole('menuitemradio', { name: 'Demo: The Goblin Road' }).click();
    await go(gm.win, `/party/${sableOfGm().id}`);
    const main = gm.win.locator('main');
    await main.getByRole('spinbutton', { name: 'Amount' }).fill('2');
    await main.getByRole('button', { name: 'Damage', exact: true }).click();
    await gm.saved();
    assert.equal(sableOfGm().hp.current, before - 2);
    for (const [name, t] of [['laptop', laptop], ['desktop', desktop]] as const) {
      await until(`Sable hurt on the ${name}`, () => sableIn(t).hp.current === before - 2 && sableIn(t).mine === true);
    }
  });

  test('no window took the focus', async () => {
    for (const t of [gm, laptop, desktop]) assert.deepEqual(await focusedWindows(t.app), []);
  });
});
