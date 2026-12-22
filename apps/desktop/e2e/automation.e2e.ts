/**
 * Table Settings → Automation (play/table/rules.ts AUTOMATIONS, `automates`):
 * each kind of automation has its own toggle under Apply Rules Automatically.
 * Kael (the Sunken Lantern's, 2024 rules) is made raging and Poisoned first
 * (his sheet edited in the vault). From Tabletop's Edit Campaign the GM opens
 * Table Settings and turns two toggles off: Conditions And Exhaustion Change
 * Rolls, and Surprise At Start Of Combat. In Play's window those two are done
 * by hand (Poisoned said, not applied; a surprised creature's Initiative to
 * roll again, its mark left for the GM to clear) while another automation
 * still runs (Rage's Advantage on a Strength save). Then the master switch
 * off: the toggles grayed, and Rage's Advantage left to the player too.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Locator, Page } from 'playwright-core';
import { go, launch, live, newWindow, openWorldMenu, role, section, userDataDir, type Launched } from './app';

describe('Table Settings: a toggle for each kind of automation', () => {
  let t: Launched;
  let play: Page;
  let chat: Locator;
  let sheet: Locator;
  const vault = () => t.vault();
  const campaign = () => live<any>(vault().worlds).find((w) => w.name === 'The Sunken Lantern');
  const scene = () => live<any>(vault().playScenes ?? {})[0];
  const tokenOf = (name: string) => live<any>(vault().tokens ?? {}).find((x) => x.sceneId === scene()?.id && x.name === name);
  const cards = (title: RegExp) => live<any>(vault().tableLog ?? {}).filter((e) => e.kind === 'card' && title.test(e.card.title));
  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 50 && !check(); i++) await t.win.waitForTimeout(100);
  };

  before(async () => {
    t = await launch();
    await t.saved();
    // Kael: a barbarian, raging, and Poisoned.
    const file = path.join(userDataDir(), 'vault', 'vault.json');
    await t.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await t.app.close().catch(() => {});
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const pc = Object.values<any>(data.pcs).find((p) => p.name === 'Kael Thorn');
    Object.assign(pc, {
      className: 'Barbarian',
      classId: 'barbarian',
      subclass: '',
      subclassId: undefined,
      hitDie: 12,
      raging: true,
      conditions: ['Poisoned'],
      traits: [...(pc.traits ?? []), { id: 'kael-rage', name: 'Rage', source: 'Barbarian', text: 'Rage.', uses: { max: 3, used: 1, reset: 'long' }, action: 'bonus' }],
    });
    writeFileSync(file, JSON.stringify(data));
    t = await launch(undefined, true);
    await section(t.win, 'Tabletop');
    await role(t.win, 'gm');
  });
  after(() => t.close());

  test('Edit Campaign → Table Settings: two toggles turned off, the rest left on', async () => {
    await openWorldMenu(t.win);
    await t.win.getByRole('menuitem', { name: 'Edit Campaign…' }).click();
    const edit = t.win.getByRole('dialog', { name: 'Edit Campaign' });
    await edit.getByRole('button', { name: 'Table Settings…' }).click();
    const settings = t.win.getByRole('dialog', { name: /Table Settings/ });
    const automation = settings.getByRole('region', { name: 'Automation' });
    await automation.getByRole('switch', { name: 'Conditions And Exhaustion Change Rolls' }).click();
    await automation.getByRole('switch', { name: 'Surprise At Start Of Combat' }).click();
    await t.saved();
    const table = campaign().tabletop.table;
    assert.equal(table.autoConditions, false);
    assert.equal(table.autoSurprise, false);
    assert.equal(table.applyRules ?? true, true, 'the master switch stays on');
    assert.equal(table.autoFeatures, undefined, 'the others as they were (on by default)');
    await t.win.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });
    await edit.getByRole('button', { name: 'Cancel' }).click();
    await edit.waitFor({ state: 'detached' });
    await t.saved();
    assert.equal(campaign().tabletop.table.autoConditions, false, 'kept: Table Settings change as they’re set');
  });

  test('in Play: those two done by hand, another automation still running', async () => {
    // The encounter's map, the fight placed; Play's window; a scene from it, started.
    const encounter = live<any>(vault().encounters).find((e) => e.worldId === campaign().id);
    await go(t.win, `/encounters/${encounter.id}`);
    await t.win.getByRole('tab', { name: /^Map/ }).click();
    await t.win.getByRole('tab', { name: 'Blank' }).click();
    await t.win.getByRole('button', { name: 'Use This Map' }).click();
    await t.win.getByRole('application').waitFor();
    await t.win.getByRole('button', { name: 'Add Tokens' }).click();
    await t.win.getByRole('button', { name: 'Place The Rest Of The Fight' }).click();
    await t.win.getByRole('button', { name: 'Close Add Tokens' }).click();
    await t.saved();
    await section(t.win, 'Play');
    await t.win.getByRole('button', { name: /^Open Play: The Sunken Lantern/ }).click();
    play = await newWindow(t);
    await play.getByRole('complementary', { name: 'Scenes' }).waitFor();
    await play.getByRole('button', { name: 'New Scene' }).first().click();
    const dialog = play.getByRole('dialog', { name: 'New Scene' });
    await dialog.locator('ul button').first().click();
    await dialog.getByRole('button', { name: 'Create Scene' }).click();
    await play.getByRole('application').waitFor();
    await waitFor(() => Boolean(scene()));
    await play.getByRole('button', { name: /^Start (The|This) Scene/ }).click();
    await waitFor(() => campaign().tabletop?.live?.sceneId === scene()?.id);
    await t.saved();
    await play.getByRole('button', { name: 'Chat', exact: true }).click();
    chat = play.getByRole('complementary', { name: 'Chat' });
    await play.getByRole('button', { name: 'Sheet', exact: true }).click();
    sheet = play.getByRole('complementary', { name: 'Sheet' });
    await sheet.getByRole('combobox', { name: 'Whose sheet' }).click();
    await play.getByRole('option', { name: 'Kael Thorn' }).click();
    await sheet.getByRole('tab', { name: 'checks' }).click();

    // Conditions off: Poisoned is said on the card, not applied; the roll as picked.
    await sheet.getByRole('button', { name: 'Dexterity check' }).click();
    await chat.locator('[data-card="check"]').last().getByText('Poisoned: Disadvantage (not applied)').waitFor();
    await t.saved();
    assert.match(cards(/^Dexterity Check$/).at(-1).card.rolls[0].expression, /^1d20/);

    // Features still on: Rage's Advantage on a Strength save, by itself.
    await sheet.getByRole('button', { name: 'Strength save' }).click();
    await waitFor(() => cards(/^Strength Save$/).length > 0);
    await t.saved();
    assert.match(cards(/^Strength Save$/).at(-1).card.rolls[0].expression, /^2d20kh1/);

    // Surprise off: said, to roll again by hand; the mark stays past its turn till the GM clears it.
    await play.getByRole('button', { name: 'Surprise…' }).click();
    const who = play.getByRole('region', { name: 'Who is surprised' });
    await who.getByRole('checkbox', { name: 'Brine Ghoul 1 is surprised' }).click();
    await who.getByRole('button', { name: 'Start Combat' }).click();
    await chat.getByText('Surprised: Brine Ghoul 1 (Initiative with Disadvantage: roll again by hand).', { exact: false }).waitFor();
    await waitFor(() => Boolean(scene()?.combat));
    const order = play.getByRole('region', { name: 'Turn order' });
    const count = scene().combat.entries.length;
    for (let i = 0; i < count; i++) await order.getByRole('button', { name: 'Next' }).click();
    await t.saved();
    assert.ok(scene().combat.entries.find((e: any) => e.tokenId === tokenOf('Brine Ghoul 1').id).surprised, 'still marked: the GM’s to clear');
    await order.getByRole('button', { name: 'Brine Ghoul 1 is no longer surprised' }).click();
    await waitFor(() => !scene().combat.entries.some((e: any) => e.surprised));
    assert.ok(!scene().combat.entries.some((e: any) => e.surprised));
  });

  test('Apply Rules Automatically off: every toggle grayed, and all done by hand', async () => {
    await play.getByRole('button', { name: 'Table Settings' }).click();
    const settings = play.getByRole('dialog', { name: /Table Settings/ });
    const automation = settings.getByRole('region', { name: 'Automation' });
    await automation.getByRole('switch', { name: 'Apply Rules Automatically' }).click();
    await t.saved();
    assert.equal(campaign().tabletop.table.applyRules, false);
    const features = automation.getByRole('switch', { name: 'Features Add To Rolls' });
    assert.equal(await features.isDisabled(), true, 'grayed while the master switch is off');
    assert.equal(await features.getAttribute('aria-checked'), 'true', 'its own choice kept, for when it’s back on');
    await play.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });

    const before = cards(/^Strength Save$/).length;
    await sheet.getByRole('button', { name: 'Strength save' }).click();
    await waitFor(() => cards(/^Strength Save$/).length > before);
    await t.saved();
    assert.match(cards(/^Strength Save$/).at(-1).card.rolls[0].expression, /^1d20/, 'Rage’s Advantage the player’s to pick');
    await sheet.getByRole('button', { name: 'Dexterity check' }).click();
    await waitFor(() => cards(/^Dexterity Check$/).length > 1);
    await t.saved();
    assert.match(cards(/^Dexterity Check$/).at(-1).card.rolls[0].expression, /^1d20/);
  });

  test('Campaign Home opens the same Table Settings', async () => {
    await section(t.win, 'Tabletop');
    await go(t.win, '/');
    await t.win.getByRole('button', { name: 'Table Settings…' }).click();
    const settings = t.win.getByRole('dialog', { name: /Table Settings/ });
    await settings.getByRole('region', { name: 'Automation' }).getByRole('switch', { name: 'Apply Rules Automatically' }).click();
    await t.saved();
    assert.equal(campaign().tabletop.table.applyRules, true);
    await t.win.keyboard.press('Escape');
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
