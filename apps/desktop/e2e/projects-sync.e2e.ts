/**
 * Your projects on your computers (docs/writing-sync.md, phase 1): two copies of Ballad on this computer, a laptop
 * and a desktop (two profiles signed in to the same made-up Monospace account), through a cloud in memory this test
 * serves (nothing real, nothing leaves the computer). Nothing syncs until the laptop turns a project on; then the
 * desktop has it, with its picture; a change on either reaches the other, the screen included; Undo Last Sync puts
 * back what it replaced; offline it says so and catches up after; one scene written in on both has both, and where the
 * same paragraph was changed it says so and keeps the other (phase 2); and taken out of the cloud, both keep it.
 * Every window stays behind yours (app.ts).
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeAccount, toBase64 } from '../src/shared/cloud/seal';
import { FakeTableCloud } from '../src/main/table/cloud/fakeServer';
import { serveFakeCloud } from '../src/main/table/cloud/wire';
import { focusedWindows, go, launch, openWorldMenu, userDataDir, type Launched } from './app';

const LIBRARY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/renderer/public/library');
const PICTURE = `${randomUUID()}.png`;
const bytes = Buffer.concat([readFileSync(path.join(LIBRARY, 'maps/5-room-river.png')), Buffer.from(`The isles ${process.pid}`)]);
const NAME = 'The Salt Road';
const WRITTEN = ['The gate was shut.', 'Ines knocked.', 'Nobody came.'];

describe('a project on two computers', () => {
  const cloud = new FakeTableCloud();
  let served: Awaited<ReturnType<typeof serveFakeCloud>>;
  let laptop: Launched;
  let desktop: Launched;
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
  const world = (t: Launched) => Object.values<any>(t.vault().worlds).find((w) => w.name.startsWith(NAME));
  const pictureOn = (profile: string) => path.join(userDataDir(profile), 'vault', 'maps', PICTURE);
  const dialog = (t: Launched) => t.win.getByRole('dialog', { name: new RegExp(`^Sync ${NAME}`) });
  const openSync = async (t: Launched) => {
    await openWorldMenu(t.win);
    await t.win.getByRole('menuitem', { name: 'Sync…' }).click();
    await dialog(t).waitFor();
  };
  const status = (t: Launched, says: string) => t.win.getByRole('button', { name: `Sync: ${says}` }).waitFor({ timeout: 30_000 });
  /** Renames the open project, as somebody does in its dialog. */
  const rename = async (t: Launched, name: string) => {
    await openWorldMenu(t.win);
    await t.win.getByRole('menuitem', { name: 'Edit World…' }).click();
    const edit = t.win.getByRole('dialog').filter({ has: t.win.getByRole('textbox', { name: 'Name' }) });
    await edit.getByRole('textbox', { name: 'Name' }).fill(name);
    await edit.getByRole('button', { name: 'Save' }).click();
  };

  before(async () => {
    served = await serveFakeCloud(cloud);
    const { account, stored } = await makeAccount(randomUUID());
    const me = { userId: account.userId, accountKey: toBase64(account.accountKey), keyId: stored.keyId, publicKey: toBase64(stored.publicKey), sealedPrivate: toBase64(stored.sealedPrivate), signPublic: toBase64(stored.signing!.signPublic), sealedSign: toBase64(stored.signing!.sealedSign) };
    const env = { BALLAD_TABLE_SERVER: served.url, BALLAD_TEST_ACCOUNT: JSON.stringify(me) };
    // The laptop has a project of its own beside the sample, with a map.
    const first = await launch(undefined, false, { profile: 'laptop' });
    const vault = first.vault();
    await first.close();
    const at = '2026-12-01T09:00:00.000Z';
    const sample = Object.values<any>(vault.worlds).find((w) => w.section === 'writing');
    const id = randomUUID();
    const { sample: _sample, ...plain } = sample;
    vault.worlds[id] = { ...plain, id, name: NAME, order: -1, createdAt: at, updatedAt: at };
    const map = Object.values<any>(vault.maps ?? {})[0] ?? {};
    const mapId = randomUUID();
    vault.maps = { ...vault.maps, [mapId]: { ...map, sample: undefined, id: mapId, worldId: id, characterId: null, name: 'The Isles', image: PICTURE, createdAt: at, updatedAt: at, deletedAt: null } };
    const of = (more: object) => ({ createdAt: at, updatedAt: at, deletedAt: null, ...more });
    vault.books.syncbook = of({ id: 'syncbook', worldId: id, title: 'The Road', partNoun: 'Chapter', targetWords: 0, order: 0 });
    vault.parts.syncpart = of({ id: 'syncpart', bookId: 'syncbook', title: 'One', order: 0 });
    const content = WRITTEN.map((text, i) => ({ id: `para${i}`, type: 'paragraph', props: { backgroundColor: 'default', textColor: 'default', textAlignment: 'left' }, content: [{ type: 'text', text, styles: {} }], children: [] }));
    vault.scenes.syncscene = of({ id: 'syncscene', bookId: 'syncbook', partId: 'syncpart', title: 'The Gate', status: 'draft', order: 0, povId: null, placeId: null, when: '', note: '', targetWords: 0, content, text: WRITTEN.join('\n'), words: 9, links: [] });
    mkdirSync(path.dirname(pictureOn('laptop')), { recursive: true });
    writeFileSync(pictureOn('laptop'), bytes);
    [laptop, desktop] = await Promise.all([launch(vault, true, { profile: 'laptop', env }), launch(undefined, false, { profile: 'desktop', env })]);
  });
  after(async () => {
    await Promise.all([laptop?.close(), desktop?.close()]);
    await served?.close();
  });

  /** Opens the project from the world menu, if it isn't the open one. */
  const openProject = async (t: Launched) => {
    await openWorldMenu(t.win);
    await t.win.getByRole('menuitemradio', { name: new RegExp(NAME) }).first().click();
    await t.win.keyboard.press('Escape');
  };

  test('nothing is in the cloud until it’s turned on, and the sample never goes', async () => {
    await openProject(laptop);
    assert.equal(cloud.projects.all.size, 0);
    await openSync(laptop);
    await dialog(laptop).getByText('This project is only on this computer.').waitFor();
    await dialog(laptop).getByRole('switch', { name: 'Sync This Project' }).click();
    await dialog(laptop).getByRole('status', { name: 'Sync status' }).getByText('In Step').waitFor({ timeout: 30_000 });
    await dialog(laptop).getByText(/In the cloud: .* of writing/).waitFor();
    await laptop.win.keyboard.press('Escape');
    await status(laptop, 'In Step');
    assert.equal(cloud.projects.all.size, 2, 'the project, and the account’s own things');
    assert.ok(readdirSync(path.join(userDataDir('laptop'), 'vault')).some((f) => f.startsWith('vault-before-sync-')), 'a copy of the vault from before');
    const sealed = [...cloud.projects.all.values()].flatMap((p) => [...p.records.values()].map((r) => Buffer.from(r.sealed)).concat([...p.files.values()].map((b) => Buffer.from(b))));
    assert.ok(!sealed.some((b) => b.includes(Buffer.from(NAME)) || b.includes(Buffer.from(`The isles ${process.pid}`))));
  });

  test('the desktop gets it, with its picture', async () => {
    await desktop.win.keyboard.press('Control+,');
    const settings = desktop.win.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('tab', { name: 'Sync' }).click();
    // (Looked for every minute by itself; Sync All My Projects, on and off again, is a look now.)
    const all = settings.getByRole('switch', { name: 'Sync All My Projects' });
    await all.waitFor({ timeout: 30_000 });
    await all.click();
    await settings.getByRole('list', { name: 'Your projects' }).getByText(NAME).waitFor({ timeout: 30_000 });
    await desktop.win.keyboard.press('Escape');
    await until('the project on the desktop', () => Boolean(world(desktop)));
    await until('its picture', () => existsSync(pictureOn('desktop')) && readFileSync(pictureOn('desktop')).equals(bytes));
    await openProject(desktop);
    await status(desktop, 'In Step');
  });

  const syncNow = async (t: Launched) => {
    await openSync(t);
    await dialog(t).getByRole('button', { name: 'Sync Now' }).click();
    await t.win.keyboard.press('Escape');
  };

  test('a change on the desktop reaches the laptop’s screen, and Undo Last Sync there puts back what it replaced', async () => {
    await rename(desktop, `${NAME} Home`);
    await until('the new name on its disk', () => world(desktop).name === `${NAME} Home`);
    await status(desktop, 'In Step');
    await until('the new name in the cloud, and on the laptop', () => {
      void laptop.win.evaluate(() => (window as any).api.sync.now());
      return world(laptop).name === `${NAME} Home`;
    });
    await laptop.win.getByText(`World · ${NAME} Home`).waitFor();
    await openSync(laptop);
    await dialog(laptop).getByText(/The last sync replaced 1 thing here/).waitFor({ timeout: 30_000 });
    await dialog(laptop).getByRole('button', { name: 'Undo Last Sync' }).click();
    await laptop.win.getByText('Put 1 thing back').waitFor();
    await laptop.win.keyboard.press('Escape');
    await until('the old name back', () => world(laptop).name === NAME);
  });

  test('offline it says so, and what was changed goes once it’s back', async () => {
    cloud.down = true;
    await rename(laptop, `${NAME} By Night`);
    await status(laptop, 'Offline');
    cloud.down = false;
    await syncNow(laptop);
    await status(laptop, 'In Step');
    await syncNow(desktop);
    await until('the name on the desktop', () => world(desktop).name === `${NAME} By Night`);
  });

  const scene = (t: Launched) => t.vault().scenes.syncscene as { text: string };
  const editor = (t: Launched) => t.win.locator('main [contenteditable="true"]').first();
  /** Writes at the end of the paragraph that says this. */
  const writeAfter = async (t: Launched, says: string, more: string) => {
    await editor(t).getByText(says).click();
    await t.win.keyboard.press('End');
    await t.win.keyboard.type(more);
    await t.saved();
  };
  const now = (t: Launched) => t.win.evaluate(() => void (window as any).api.sync.now());
  /** Both write with the cloud out of reach; then the laptop's goes first, and the desktop brings the two together. */
  const apart = async (write: () => Promise<void>, desktopHas: RegExp) => {
    cloud.down = true;
    await write();
    cloud.down = false;
    const before = scene(laptop).text;
    await until('the laptop’s in the cloud', () => (void now(laptop), true));
    await status(laptop, 'In Step');
    assert.equal(scene(laptop).text, before);
    await until('both on the desktop', () => (void now(desktop), desktopHas.test(scene(desktop).text)));
    await status(desktop, 'In Step');
    await until('both on the laptop', () => (void now(laptop), scene(laptop).text === scene(desktop).text));
  };

  test('one scene, open and written in on both: both changes are there, on both screens, and the caret stays put', async () => {
    for (const t of [laptop, desktop]) {
      await go(t.win, '/manuscript/syncscene');
      await editor(t).getByText(WRITTEN[2]!).waitFor();
    }
    await apart(async () => {
      await writeAfter(laptop, WRITTEN[0]!, ' It had been for years.');
      await writeAfter(desktop, WRITTEN[2]!, ' Then a lamp.');
      // (In the middle of a paragraph: 'Then a' | ' lamp.')
      for (let i = 0; i < 6; i++) await desktop.win.keyboard.press('ArrowLeft');
    }, /for years[\s\S]*Then a lamp/);
    assert.equal(scene(laptop).text, 'The gate was shut. It had been for years.\nInes knocked.\nNobody came. Then a lamp.');
    for (const t of [laptop, desktop]) {
      await editor(t).getByText('It had been for years.').waitFor();
      await editor(t).getByText('Then a lamp.').waitFor();
    }
    assert.equal(Object.values<any>(desktop.vault().revisions ?? {}).filter((r) => r.sceneId === 'syncscene' && r.label).length, 0);
    await desktop.win.keyboard.type(' small');
    await desktop.saved();
    assert.match(scene(desktop).text, /Then a small lamp\./);
    await openSync(desktop);
    await dialog(desktop).getByRole('list', { name: 'Brought together' }).getByText('Both changes are there.').waitFor();
    if (process.env.BALLAD_E2E_SHOT) await desktop.win.screenshot({ path: process.env.BALLAD_E2E_SHOT });
    await desktop.win.keyboard.press('Escape');
  });

  test('the same paragraph changed on both: it says so, and the other is in the scene’s revisions', async () => {
    await now(desktop);
    await until('in step again', () => (void now(laptop), /small/.test(scene(laptop).text)));
    await apart(async () => {
      await writeAfter(laptop, WRITTEN[1]!, ' Twice.');
      await writeAfter(desktop, WRITTEN[1]!, ' Softly.');
    }, /knocked\. (Twice|Softly)\./);
    await desktop.win.getByText('“The Gate” was changed in the same place on two computers').waitFor();
    assert.match(scene(laptop).text, /Ines knocked\. Softly\./);
    await until('the other kept on both', () => [laptop, desktop].every((t) => Object.values<any>(t.vault().revisions).some((r) => r.sceneId === 'syncscene' && /Ines knocked\. Twice\./.test(r.text))));
  });

  test('Edit World left open while it’s renamed on the other: it shows the new name, and Save keeps it', async () => {
    await openWorldMenu(laptop.win);
    await laptop.win.getByRole('menuitem', { name: 'Edit World…' }).click();
    const edit = laptop.win.getByRole('dialog', { name: 'Edit World' });
    await edit.getByRole('textbox', { name: 'Genre' }).fill('Sea Gothic');
    await rename(desktop, `${NAME} At Dawn`);
    await until('the new name on the laptop', () => (void now(desktop), void now(laptop), world(laptop).name === `${NAME} At Dawn`));
    assert.equal(await edit.getByRole('textbox', { name: 'Name' }).inputValue(), `${NAME} At Dawn`);
    assert.equal(await edit.getByRole('textbox', { name: 'Genre' }).inputValue(), 'Sea Gothic');
    await edit.getByRole('button', { name: 'Save' }).click();
    await until('both changes on both', () => (void now(laptop), void now(desktop), [laptop, desktop].every((t) => world(t).name === `${NAME} At Dawn` && world(t).genre === 'Sea Gothic')));
  });

  test('taken out of the cloud, both computers keep it, and neither syncs it', async () => {
    await openSync(laptop);
    await dialog(laptop).getByRole('button', { name: 'Remove From The Cloud…' }).click();
    await laptop.win.getByRole('alertdialog').getByRole('button', { name: 'Remove From The Cloud' }).click();
    await dialog(laptop).getByText('This project is only on this computer.').waitFor();
    await laptop.win.keyboard.press('Escape');
    assert.equal(cloud.projects.all.size, 1);
    // (The desktop may have seen it by itself already: then there's no Sync Now to press.)
    await desktop.win.evaluate(() => (window as any).api.sync.now());
    await desktop.win.getByRole('button', { name: /^Sync: / }).waitFor({ state: 'detached' });
    assert.ok(world(laptop) && world(desktop));
    assert.equal(cloud.projects.all.size, 1);
  });

  test('no window took the focus', async () => {
    for (const t of [laptop, desktop]) assert.deepEqual(await focusedWindows(t.app), []);
  });
});
