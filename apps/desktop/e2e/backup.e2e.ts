/**
 * Settings → Data → Import A Backup: a file that isn't Ballad's (or is
 * damaged) is refused, saying why; a backup is summed up before anything
 * changes; Add Its Worlds puts copies beside yours; Replace Everything asks
 * to be typed, keeps a dated copy of what was there beside the vault, and
 * can be undone. The Open dialog answers with files the test writes.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { launch, live, userDataDir, type Launched } from './app';

describe('import a backup', () => {
  let t: Launched;
  const dir = path.join(os.tmpdir(), `ballad-e2e-backup-${process.pid}`);
  before(async () => {
    mkdirSync(dir, { recursive: true });
    t = await launch();
  });
  after(() => t.close());

  const settings = () => t.win.getByRole('dialog', { name: 'Settings' });
  const dialog = () => t.win.getByRole('dialog', { name: 'Import A Backup' });
  const worlds = () => live<any>(t.vault().worlds);

  /** Opens Settings → Data → Import A Backup, the Open dialog answering with this file. */
  const importFile = async (name: string, content: string) => {
    const file = path.join(dir, name);
    writeFileSync(file, content);
    await t.app.evaluate(({ dialog }, f) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
    }, file);
    if (!(await settings().isVisible())) {
      await t.win.keyboard.press('Control+,');
      await settings().getByRole('tab', { name: 'Data' }).click();
    }
    await settings().getByRole('button', { name: 'Import A Backup' }).click();
    await dialog().waitFor();
  };

  test('a file that isn’t a Ballad backup, or is damaged or hostile, is refused, saying why', async () => {
    await importFile('notes.json', JSON.stringify({ workspaces: { a: 1 } }));
    await dialog().getByRole('alert').getByText('That isn’t a Ballad backup', { exact: false }).waitFor();
    await dialog().getByRole('button', { name: 'Cancel' }).click();
    await importFile('newer.json', JSON.stringify({ version: 99, worlds: {}, books: {} }));
    await dialog().getByRole('alert').getByText('made by a newer Ballad', { exact: false }).waitFor();
    await dialog().getByRole('button', { name: 'Cancel' }).click();
    await importFile('hostile.json', '{"version":5,"books":{},"worlds":{"w":{"id":"w","name":"x","section":"writing","order":0,"__proto__":{"admin":true}}}}');
    await dialog().getByRole('alert').getByText('__proto__', { exact: false }).waitFor();
    await dialog().getByRole('button', { name: 'Cancel' }).click();
    assert.equal(worlds().length, 3, 'nothing changed');
  });

  test('a backup summed up first; Add Its Worlds puts copies beside yours', async () => {
    await t.saved();
    const backup = readFileSync(path.join(userDataDir(), 'vault', 'vault.json'), 'utf8');
    await importFile('ballad-export.json', backup);
    const list = dialog().getByRole('list', { name: 'Its worlds' });
    await list.getByText('The Glass Archipelago').waitFor();
    assert.equal(await list.getByRole('listitem').count(), 3);
    await dialog().getByText('Pictures and music aren’t in the file', { exact: false }).waitFor();
    assert.equal(worlds().length, 3, 'nothing changes before you choose');
    await dialog().getByRole('button', { name: /^Add Its Worlds/ }).click();
    await dialog().waitFor({ state: 'hidden' });
    await t.saved();
    const names = worlds().map((w) => w.name);
    assert.equal(names.length, 6);
    assert.ok(names.includes('The Glass Archipelago (From Backup)'));
    const copy = worlds().find((w) => w.name === 'The Glass Archipelago (From Backup)');
    assert.ok(live<any>(t.vault().scenes).some((s) => t.vault().books[s.bookId]?.worldId === copy.id), 'with its scenes');
  });

  test('Replace Everything: typed to confirm, a dated copy kept beside the vault, and Undo', async () => {
    const stamp = '2026-01-01T00:00:00.000Z';
    const base = { createdAt: stamp, updatedAt: stamp, deletedAt: null };
    const small = {
      version: 5,
      worlds: { w1: { ...base, id: 'w1', name: 'Only Me', section: 'writing', genre: '', era: '', summary: '', order: 0 } },
      books: { b1: { ...base, id: 'b1', worldId: 'w1', title: 'Book One', partNoun: 'Act', targetWords: 0, order: 0 } },
      parts: { p1: { ...base, id: 'p1', bookId: 'b1', title: '', order: 0 } },
      scenes: { s1: { ...base, id: 's1', bookId: 'b1', partId: 'p1', title: 'Hello', status: 'draft', order: 0, povId: null, placeId: null, when: '', note: '', targetWords: 0, content: [], text: '', words: 0, links: [] } },
    };
    await importFile('small.json', JSON.stringify(small));
    await dialog().getByRole('button', { name: /^Replace Everything/ }).click();
    const go = dialog().getByRole('button', { name: 'Replace Everything' });
    assert.equal(await go.isDisabled(), true, 'not until it’s typed');
    await dialog().getByRole('textbox', { name: /Type REPLACE/ }).fill('replace');
    await go.click();
    await dialog().waitFor({ state: 'hidden' });
    await t.saved();
    assert.deepEqual(worlds().map((w) => w.name), ['Only Me']);
    const kept = readdirSync(path.join(userDataDir(), 'vault')).filter((f) => /^vault-before-import-\d{4}-\d\d-\d\d \d{6}\.json$/.test(f));
    assert.equal(kept.length, 1, 'a dated copy beside the vault');
    assert.equal(live<any>(JSON.parse(readFileSync(path.join(userDataDir(), 'vault', kept[0]!), 'utf8')).worlds).length, 6);
    await t.win.getByRole('button', { name: 'Undo' }).last().click();
    await t.saved();
    assert.equal(worlds().length, 6);
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
