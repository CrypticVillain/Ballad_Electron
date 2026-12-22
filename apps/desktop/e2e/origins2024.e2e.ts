/**
 * Character origins under each ruleset (lib/rulesets/srd52/origins.ts): a
 * character made end to end in the creator under the 2024 rules (class, then a
 * background with its ability increases and Origin feat, then a species with
 * its ancestry and languages; package B's gold), and one under the 2014 rules
 * just as the creator always made them (species bonuses, the old order).
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { choose, go, launch, live, role, section, type Launched } from './app';

describe('Origins (2024)', () => {
  let t: Launched;
  before(async () => {
    t = await launch();
    await section(t.win, 'Tabletop');
    await role(t.win, 'player');
  });
  after(() => t.close());

  const main = () => t.win.locator('main');
  const pc = (name: string) => live<any>(t.vault().pcs).find((p) => p.name === name);
  const steps = async () => {
    const nav = main().getByRole('navigation', { name: 'Steps' });
    await nav.getByRole('button').first().waitFor();
    return (await nav.getByRole('button').allTextContents()).map((s) => s.replace(/^\d+/, '').trim());
  };
  const next = () => main().getByRole('button', { name: /^Next:/ }).click();
  const group = (name: string) => main().getByRole('group', { name, exact: true });
  const button = (name: string | RegExp) => main().getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });

  test('a 2024 character: class, background (increases and Origin feat), species, ability scores, gear', async () => {
    await go(t.win, '/create');
    await t.win.getByRole('textbox', { name: 'Character name' }).fill('Mira Saltwell');
    await choose(t.win, 'Campaign', 'No Campaign');
    assert.equal(await main().getByRole('note', { name: 'Ruleset in use' }).innerText(), '5E 2024');
    assert.deepEqual(await steps(), ['Name', 'Class', 'Background', 'Species', 'Ability Scores', 'Equipment', 'Review']);
    await choose(t.win, 'Alignment', 'Neutral Good');

    await next();
    await button(/^Fighter/).click();
    await group('Pick 2 Skills').getByRole('button', { name: 'Perception', exact: true }).click();
    await group('Pick 2 Skills').getByRole('button', { name: 'Survival', exact: true }).click();

    await next();
    await button(/^Acolyte/).click();
    await button('+2 And +1').click();
    await group('+2 To').getByRole('button', { name: 'Wisdom' }).click();
    await group('+1 To').getByRole('button', { name: 'Charisma' }).click();
    const feat = main().getByRole('region', { name: 'Origin feat: Magic Initiate' });
    await feat.getByRole('group', { name: 'Spellcasting Ability' }).getByRole('button', { name: 'Wisdom' }).click();
    for (const spell of ['Guidance', 'Light', 'Bless']) await feat.getByRole('button', { name: spell, exact: true }).click();

    await next();
    await button(/^Dragonborn/).click();
    await group('Draconic Ancestry').getByRole('button', { name: /^Red/ }).click();
    await group('Languages: Common And 2 · 0 / 2').getByRole('button', { name: 'Dwarvish' }).click();
    await main().getByRole('button', { name: 'Giant', exact: true }).click();
    await main().getByText('Breath Weapon', { exact: true }).waitFor();

    await next();
    await main().getByText('Your background’s increases are added for you', { exact: false }).waitFor();
    await next();
    // Class Choices: a fighter's Weapon Mastery, left for the sheet.
    await main().getByRole('heading', { name: 'Class Choices' }).waitFor();
    await next();
    await button(/^B: 50 GP/).click();
    await next();
    await main().getByRole('button', { name: 'Create Character' }).click();
    await t.saved();

    const mira = pc('Mira Saltwell');
    assert.equal(mira.ruleset, 'srd-5.2');
    assert.equal(mira.worldId, null);
    assert.deepEqual([mira.species, mira.className, mira.background, mira.alignment, mira.lineageId, mira.size], ['Dragonborn', 'Fighter', 'Acolyte', 'Neutral Good', 'red', 'Medium']);
    // The fighter's standard array (Strength first), then the background's +2 Wisdom and +1 Charisma.
    assert.deepEqual(mira.abilities, { str: 15, dex: 13, con: 14, int: 10, wis: 14, cha: 9 });
    assert.deepEqual(mira.skills, ['Perception', 'Survival', 'Insight', 'Religion']);
    const breath = mira.traits.find((f: any) => f.name === 'Breath Weapon');
    assert.deepEqual([breath.roll, breath.uses.max, breath.uses.reset], ['1d10', 2, 'long']);
    assert.match(breath.text, /Red \(Fire\)/);
    assert.ok(mira.traits.some((f: any) => f.name === 'Magic Initiate (Cleric)' && f.source === 'Feat'));
    assert.deepEqual(mira.spells.map((s: any) => s.name).sort(), ['Bless', 'Guidance', 'Light']);
    assert.equal(mira.spellcasting, 'wis', 'a fighter casts the feat’s spells with its ability');
    assert.equal(mira.currency.gp, 50 + 4, 'the background’s 50 GP, and the Fighter’s option A’s 4 GP');
    assert.match(mira.proficiencies, /Calligrapher's Supplies\nLanguages: Common, Dwarvish, Giant$/);
  });

  test('a 2014 character, as the 2014 creator always made them', async () => {
    await go(t.win, '/create');
    await t.win.getByRole('textbox', { name: 'Character name' }).fill('Bram Oldwick');
    await choose(t.win, 'Campaign', 'No Campaign');
    await choose(t.win, 'Ruleset', '5e 2014 Rules (SRD 5.1)');
    assert.equal(await main().getByRole('note', { name: 'Ruleset in use' }).innerText(), '5E 2014');
    assert.equal(await main().getByRole('combobox', { name: 'Alignment' }).count(), 0);
    assert.deepEqual(await steps(), ['Name', 'Species', 'Class', 'Background', 'Ability Scores', 'Equipment', 'Review']);
    await next();
    await button(/^Dwarf/).click();
    await next();
    await button(/^Fighter/).click();
    await next();
    await button(/^Acolyte/).click();
    await next();
    await main().getByText('Species bonuses are added for you', { exact: false }).waitFor();
    await next();
    await next();
    await main().getByRole('button', { name: 'Create Character' }).click();
    await t.saved();

    const bram = pc('Bram Oldwick');
    assert.equal(bram.ruleset, 'srd-5.1');
    assert.equal(bram.species, 'Hill Dwarf');
    // The fighter's standard array, then the hill dwarf's +2 Constitution and +1 Wisdom.
    assert.deepEqual(bram.abilities, { str: 15, dex: 13, con: 16, int: 10, wis: 13, cha: 8 });
    assert.ok(!bram.traits.some((f: any) => f.source === 'Feat'), 'no Origin feats in 2014');
    assert.equal(bram.lineageId, undefined);
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
