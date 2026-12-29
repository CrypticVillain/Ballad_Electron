/**
 * Settings → Storage (docs/cloudflare-files.md): the Monospace account's cloud
 * storage, on a cloud in memory (nothing real, nothing leaves the computer). A
 * character and its picture, in the Trash and deleted for good there, wait in
 * the cloud trash by name; another app's file is an encrypted one, and a
 * warning says so before it's deleted; Restore puts the character and its
 * picture back; and deleted files can be kept a shorter time.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeAccount, toBase64 } from '../src/shared/cloud/seal';
import { FakeTableCloud } from '../src/main/table/cloud/fakeServer';
import { serveFakeCloud } from '../src/main/table/cloud/wire';
import { choose, focusedWindows, launch, openWorldMenu, userDataDir, type Launched } from './app';

const LIBRARY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/renderer/public/library');
const PORTRAIT = `${randomUUID()}.png`;

describe('Settings → Storage, and the cloud trash', () => {
  const cloud = new FakeTableCloud();
  let served: Awaited<ReturnType<typeof serveFakeCloud>>;
  let t: Launched;
  let me = '';
  const picture = () => path.join(userDataDir('storage'), 'vault', 'maps', PORTRAIT);
  const bytes = readFileSync(path.join(LIBRARY, 'maps/5-room-river.png'));
  const trash = () => cloud.trashed.get(me) ?? [];
  const sable = () => Object.values<any>(t.vault().pcs).find((p) => p.name === 'Sable Quill');
  const until = async (what: string, ok: () => boolean) => {
    for (let i = 0; i < 300; i++) {
      try {
        if (ok()) return;
      } catch {
        // half-written, or not there yet
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail(`never: ${what}`);
  };
  const settings = () => t.win.getByRole('dialog', { name: 'Settings' });
  const deleted = () => settings().getByRole('list', { name: 'Deleted files' });
  const openStorage = async () => {
    await t.win.keyboard.press('Control+,');
    await settings().getByRole('tab', { name: 'Storage' }).click();
    await settings().getByRole('meter', { name: 'Storage used' }).waitFor();
  };

  before(async () => {
    served = await serveFakeCloud(cloud);
    const { account, stored } = await makeAccount(randomUUID());
    me = account.userId;
    const player = { userId: me, accountKey: toBase64(account.accountKey), keyId: stored.keyId, publicKey: toBase64(stored.publicKey), sealedPrivate: toBase64(stored.sealedPrivate), signPublic: toBase64(stored.signing!.signPublic), sealedSign: toBase64(stored.signing!.sealedSign) };
    const env = { BALLAD_TABLE_SERVER: served.url, BALLAD_TEST_ACCOUNT: JSON.stringify(player) };
    const first = await launch(undefined, false, { profile: 'storage' });
    const vault = first.vault();
    await first.close();
    const sample = Object.values<any>(vault.pcs).find((p) => p.name === 'Wren Ashdown' && !p.worldId);
    delete vault.pcs[sample.id];
    const id = randomUUID();
    vault.pcs[id] = { ...sample, id, name: 'Sable Quill', worldId: null, mine: true, image: PORTRAIT, sample: undefined, deletedAt: new Date().toISOString() };
    mkdirSync(path.dirname(picture()), { recursive: true });
    writeFileSync(picture(), bytes);
    // Two files of Overture's, in the trash since yesterday.
    const theirs = (size: number) => ({ id: randomUUID(), app: 'overture', name: `${me}/x${size}`, size, title: null, sealed: new Uint8Array(1), note: null, at: Date.now() - 2 * 86_400_000, asked: false, taken: null });
    cloud.trashed.set(me, [theirs(3_000_000), theirs(5_000_000)]);
    t = await launch(vault, true, { profile: 'storage', env });
  });
  after(async () => {
    await t?.close();
    await served?.close();
  });

  test('a character in the Trash still has its picture in the cloud; deleted for good there, it waits in the cloud trash, by name', async () => {
    await until('the picture in the account', () => cloud.ownFiles.get(me)?.size === 1);
    await openWorldMenu(t.win);
    await t.win.getByRole('menuitem', { name: 'Trash…' }).click();
    await t.win.getByRole('dialog', { name: 'Trash' }).getByRole('button', { name: /^Delete Character · Sable Quill forever/ }).click();
    await t.win.getByRole('alertdialog').getByRole('button', { name: 'Delete Forever' }).click();
    await until('the picture in the cloud trash', () => trash().length === 3 && cloud.ownFiles.get(me)!.size === 0);
    await t.win.keyboard.press('Escape');
    rmSync(picture(), { force: true });
    await openStorage();
    await deleted().getByText('Character · Sable Quill').waitFor();
    assert.equal(await deleted().getByText('Encrypted File').count(), 2);
    await settings().getByText(/of 5 GB used/).waitFor();
    if (process.env.BALLAD_SHOTS) await t.win.screenshot({ path: path.join(process.env.BALLAD_SHOTS, 'storage.png') });
  });

  test('by app; Restore puts the character and its picture back', async () => {
    await choose(t.win, 'Show files from', 'Overture');
    await deleted().getByRole('listitem').nth(1).waitFor();
    assert.equal(await deleted().getByRole('listitem').count(), 2);
    await choose(t.win, 'Show files from', 'Every App');
    await deleted().getByRole('button', { name: 'Restore Character · Sable Quill' }).click();
    await deleted().getByText('Character · Sable Quill').waitFor({ state: 'detached' });
    await until('Sable back', () => sable() && !sable().deletedAt);
    await until('her picture back', () => existsSync(picture()) && readFileSync(picture()).equals(bytes));
    assert.deepEqual([trash().length, cloud.ownFiles.get(me)!.size], [2, 1]);
  });

  test('another app’s file: asked back, it waits for that app; deleted, a warning says nobody here can tell what it is', async () => {
    await deleted().getByRole('button', { name: 'Restore Encrypted File' }).first().click();
    await deleted().getByText('Waiting for Overture to put it back.').waitFor();
    await deleted().getByRole('button', { name: 'Cancel restoring Encrypted File' }).click();
    await deleted().getByText('Waiting for Overture to put it back.').waitFor({ state: 'detached' });
    assert.ok(trash().every((x) => !x.asked));
    await deleted().getByRole('button', { name: 'Delete Encrypted File forever' }).first().click();
    const ask = t.win.getByRole('alertdialog');
    await ask.getByText(/Overture sealed this file/).waitFor();
    await ask.getByRole('button', { name: 'Delete Forever' }).click();
    await until('one left', () => trash().length === 1);
  });

  test('a shorter time says what goes at once, and asks first', async () => {
    await choose(t.win, 'Keep deleted files in every app', '1 Day');
    const ask = t.win.getByRole('alertdialog');
    await ask.getByText('Delete 1 file now?').waitFor();
    await ask.getByRole('button', { name: 'Cancel' }).click();
    assert.deepEqual([cloud.keep.get(me), trash().length], [undefined, 1]);
    await choose(t.win, 'Keep deleted files in every app', '1 Day');
    await ask.getByRole('button', { name: 'Delete Now' }).click();
    await until('it went', () => trash().length === 0 && cloud.keep.get(me)?.days === 1);
    await settings().getByText('Nothing in it.').waitFor();
    // One app of its own.
    await choose(t.win, 'Keep Ballad’s deleted files', '30 Days');
    await until('Ballad’s own', () => cloud.keep.get(me)?.apps.get('ballad') === 30);
  });

  test('no window took the focus', async () => assert.deepEqual(await focusedWindows(t.app), []));
});
