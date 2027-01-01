/**
 * What sync stands on, before there is any (docs/writing-sync.md, phase 0): a vault from a newer Ballad isn't opened
 * or written over, and a scene that changes elsewhere while it's open shows its new text, never under your typing.
 * The sync itself isn't in the app yet: BALLAD_TEST_SYNC=1 lets a test hand the window what one would.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { launch, live, rail, section, type Launched } from './app';

test('a vault from a newer Ballad says so, and stays as it was', async () => {
  const newer = { version: 99, worlds: {}, somethingNew: { a: 1 } };
  const t = await launch(newer, false, { shows: 'text=Update Ballad to open your vault' });
  try {
    await t.win.getByRole('button', { name: 'Show The Vault Folder' }).waitFor();
    assert.equal(await t.win.locator('nav[aria-label="Modules"]').count(), 0);
    // (Longer than the vault's pause before it saves.)
    await t.win.waitForTimeout(900);
    assert.deepEqual(t.vault(), newer);
    if (process.env.BALLAD_E2E_SHOT) await t.win.screenshot({ path: process.env.BALLAD_E2E_SHOT });
  } finally {
    await t.close();
  }
  assert.deepEqual(t.errors, []);
});

describe('a scene that changed on another computer', () => {
  let t: Launched;
  before(async () => {
    t = await launch(undefined, false, { env: { BALLAD_TEST_SYNC: '1' } });
    await section(t.win, 'Writing');
    await rail(t.win, 'Manuscript');
    await t.win.locator('aside').first().getByRole('link', { name: /^1 · Low Tide/ }).click();
    await editor().waitFor();
  });
  after(() => t.close());

  const editor = () => t.win.locator('main [contenteditable="true"]').first();
  const scene = () => live<any>(t.vault().scenes).find((s) => s.title === 'Low Tide');
  /** What a sync would hand over: this scene with a paragraph more, over the one it found. */
  const arrives = (text: string) => {
    const before = scene();
    const content = [...before.content, { id: `from-elsewhere-${text.length}`, type: 'paragraph', props: { backgroundColor: 'default', textColor: 'default', textAlignment: 'left' }, content: [{ type: 'text', text, styles: {} }], children: [] }];
    const record = { ...before, content, text: `${before.text}\n${text}`, updatedAt: new Date(Date.parse(before.updatedAt) + 1).toISOString() };
    return t.win.evaluate(([b, r]) => (window as any).__balladTakeSync([{ collection: 'scenes', id: b.id, before: b, record: r }]) as Promise<{ taken: string[] }>, [before, record] as const);
  };
  const toEnd = async () => {
    const last = editor().locator('p').last();
    const box = (await last.boundingBox())!;
    await last.click({ position: { x: box.width - 2, y: box.height - 4 } });
    await t.win.keyboard.press('End');
  };

  test('shows its new text where it’s open, saved once, and not as your edit', async () => {
    const id = scene().id;
    assert.deepEqual(await arrives('The bell rang twice, across the water.'), { taken: [`scenes/${id}`] });
    await editor().getByText('The bell rang twice, across the water.').waitFor();
    const stamp = scene().updatedAt;
    await t.saved();
    assert.equal(scene().updatedAt, stamp, 'showing it isn’t a change');
    // Undo is for what you did: it doesn't take out what came.
    await editor().click();
    await t.win.keyboard.press('Control+z');
    await t.saved();
    assert.match(scene().text, /The bell rang twice/);
    await editor().getByText('The bell rang twice, across the water.').waitFor();
  });

  test('waits while you’re typing in it, and your words stay', async () => {
    await toEnd();
    await t.win.keyboard.type(' Ines counted.');
    await t.saved();
    assert.deepEqual(await arrives('Too early.'), { taken: [] });
    assert.doesNotMatch(await editor().innerText(), /Too early/);
    // Once you've stopped for a while, it's taken, your words with it.
    await t.win.waitForTimeout(5300);
    assert.equal((await arrives('Now it comes.')).taken.length, 1);
    await editor().getByText('Now it comes.').waitFor();
    assert.match(await editor().innerText(), /Ines counted\./);
    await toEnd();
    await t.win.keyboard.type(' And on.');
    await t.saved();
    assert.match(scene().text, /Ines counted\.[\s\S]*Now it comes\. And on\./);
    assert.deepEqual(t.errors, []);
  });
});
