/**
 * The rules of play by ruleset (lib/rulesets: conditions.ts, mastery.ts,
 * srd51/encounters.ts, srd52/rules.ts): the Sunken Lantern sample under the
 * 2024 rules, switched to the 2014 rules and back. The Library starts on the
 * campaign's SRD; an encounter is rated Low to High (2024) then Easy to
 * Deadly (2014); exhaustion set on a sheet takes 2 a level off a roll in Play;
 * a mastered weapon's property (Vex) is on its attack card in Play.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { choose, go, launch, live, newWindow, rail, role, section, type Launched } from './app';

describe('Rules by ruleset', () => {
  let t: Launched;
  let play: Page;
  before(async () => {
    t = await launch();
    await section(t.win, 'Tabletop');
    await role(t.win, 'gm');
  });
  after(() => t.close());

  const main = () => t.win.locator('main');
  const lantern = () => live<any>(t.vault().worlds).find((w) => w.name === 'The Sunken Lantern');
  const brin = () => live<any>(t.vault().pcs).find((p) => p.name === 'Brin Ashvale');

  test('the Library starts on the campaign’s SRD: the 2024 one (the sample plays by it)', async () => {
    assert.equal(lantern().tabletop.ruleset, 'srd-5.2');
    await go(t.win, '/library/spells');
    const book = t.win.getByRole('combobox', { name: 'Book' });
    await book.waitFor();
    assert.equal(await book.inputValue(), 'srd-2024');
    // Every book is still a pick away.
    await book.selectOption('');
    assert.equal(await book.inputValue(), '');
  });

  test('an encounter under the 2024 rules: Low to High', async () => {
    await go(t.win, '/library/encounters');
    await t.win.getByText('Build One', { exact: false }).first().click();
    for (const d of ['Low', 'Moderate', 'High']) await main().getByText(new RegExp(`^${d} · [\\d,]+ XP$`)).waitFor();
    assert.equal(await main().getByText(/^Deadly · /).count(), 0);
  });

  test('switched to the 2014 rules: the Library and encounters follow (Easy to Deadly, with the multiplier); then back', async () => {
    await rail(t.win, 'Campaign Home');
    await choose(t.win, 'Ruleset', '5e 2014');
    await t.win.getByRole('alertdialog').getByRole('button', { name: 'Change Ruleset' }).click();
    await t.saved();
    assert.equal(lantern().tabletop.ruleset, 'srd-5.1');
    await go(t.win, '/library/spells');
    const book = t.win.getByRole('combobox', { name: 'Book' });
    await book.waitFor();
    assert.equal(await book.inputValue(), 'srd-2014');
    await go(t.win, '/library/encounters');
    await t.win.getByText('Build One', { exact: false }).first().click();
    for (const d of ['Easy', 'Medium', 'Hard', 'Deadly']) await main().getByText(new RegExp(`^${d} · [\\d,]+ XP$`)).waitFor();
    assert.equal(await main().getByText(/^Moderate · /).count(), 0);
    // Back to the 2024 rules, for Weapon Mastery below.
    await rail(t.win, 'Campaign Home');
    await choose(t.win, 'Ruleset', '5e 2024');
    await t.win.getByRole('alertdialog').getByRole('button', { name: 'Change Ruleset' }).click();
    await t.saved();
    assert.equal(lantern().tabletop.ruleset, 'srd-5.2');
  });

  test('on Brin’s sheet: two levels of exhaustion, and the shortsword mastered', async () => {
    await go(t.win, `/party/${brin().id}`);
    const exhaustion = main().getByLabel('Exhaustion', { exact: true });
    await exhaustion.getByRole('button', { name: 'More exhaustion' }).click();
    await exhaustion.getByRole('button', { name: 'More exhaustion' }).click();
    await t.saved();
    assert.equal(brin().exhaustion, 2);
    assert.ok(brin().conditions.includes('Exhaustion'));
    // Unlocked: picked by hand (the count is the class's, a guide).
    await t.win.getByRole('button', { name: 'Locked' }).click();
    const mastery = main().getByRole('region', { name: 'Weapon Mastery' });
    await mastery.getByRole('button', { name: /^Shortsword · Vex/ }).click();
    await t.win.getByRole('button', { name: 'Unlocked' }).click();
    await t.saved();
    assert.deepEqual(brin().masteries, ['Shortsword']);
  });

  test('in Play: the exhaustion comes off a check, and the shortsword’s attack carries Vex', async () => {
    await section(t.win, 'Play');
    await t.win.getByRole('button', { name: /^Open Play: The Sunken Lantern/ }).click();
    play = await newWindow(t);
    await play.getByRole('button', { name: 'Sheet', exact: true }).click();
    const sheet = play.getByRole('complementary', { name: 'Sheet' });
    const whose = sheet.getByRole('combobox', { name: 'Whose sheet' });
    if (await whose.count()) {
      await whose.click();
      await play.getByRole('option', { name: 'Brin Ashvale' }).click();
    }
    await sheet.getByLabel('Exhaustion level').filter({ hasText: '2' }).waitFor();
    await sheet.getByRole('tab', { name: 'checks' }).click();
    await sheet.getByRole('button', { name: 'Strength check' }).click();
    const chat = play.getByRole('complementary', { name: 'Chat' });
    if (!(await chat.count())) await play.getByRole('button', { name: 'Chat', exact: true }).click();
    const check = chat.locator('[data-card="check"]').filter({ hasText: 'Strength Check' }).last();
    await check.getByText('Exhaustion 2: −4').waitFor();
    await check.getByText(/1d20[+-]\d+-4/).first().waitFor();

    await sheet.getByRole('tab', { name: 'actions' }).click();
    await sheet.getByRole('button', { name: 'Attack with Shortsword' }).click();
    const attack = chat.locator('[data-card="attack"]').filter({ hasText: 'Shortsword' }).last();
    await attack.getByText(/Vex · Advantage on your next attack/).waitFor();
    await t.saved();
    const log = live<any>(t.vault().tableLog);
    const card = log.filter((e) => e.kind === 'card' && e.card.title === 'Shortsword').at(-1).card;
    assert.equal(card.mastery.property, 'Vex');
    assert.match(card.facts.find((f: any) => f.label === 'Conditions').value, /Exhaustion 2: −4/, 'attacks take it too');
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
