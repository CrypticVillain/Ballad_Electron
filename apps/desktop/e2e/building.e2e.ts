/**
 * Building a character's class picks (lib/rulesets/building.ts): a 2024
 * rogue made at level 6 in the creator, with Expertise at 1 and 6, an
 * improvement at 4 and the weapons they master; a 2024 cleric with the
 * Thaumaturge order (one more cantrip, Wisdom on Arcana and Religion); and
 * every pick skipped, then set by hand on the sheet (Expertise, a mastery,
 * the order, Armor Class).
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { choose, go, launch, live, role, section, type Launched } from './app';

describe('Building', () => {
  let t: Launched;
  before(async () => {
    t = await launch();
    await section(t.win, 'Tabletop');
    await role(t.win, 'player');
  });
  after(() => t.close());

  const main = () => t.win.locator('main');
  const pc = (name: string) => live<any>(t.vault().pcs).find((p) => p.name === name);
  const step = (name: string) => main().getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: new RegExp(`${name}$`) }).click();
  const group = (name: string | RegExp, within = main()) => within.getByRole('group', { name });
  const chip = (g: ReturnType<typeof group>, name: string | RegExp) => g.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }).click();

  /** The creator's first steps: a name, no campaign (the 2024 rules), a level, a class and its skills. */
  async function start(name: string, level: number, cls: RegExp, skills: string[]) {
    await go(t.win, '/create');
    await t.win.getByRole('textbox', { name: 'Character name' }).fill(name);
    await choose(t.win, 'Campaign', 'No Campaign');
    for (let l = 1; l < level; l++) await main().getByRole('button', { name: 'More' }).click();
    await step('Class');
    await main().getByRole('button', { name: cls }).click();
    for (const s of skills) await chip(group(/^Pick \d Skills$/), s);
  }

  test('a 2024 rogue made at level 6: Expertise at 1 and 6, Dexterity at 4, two weapons mastered', async () => {
    await start('Nim Quickfoot', 6, /^Rogue/, ['Acrobatics', 'Perception', 'Investigation', 'Insight']);
    await step('Background');
    await main().getByRole('button', { name: /^Criminal/ }).click();
    await step('Species');
    await main().getByRole('button', { name: /^Halfling/ }).click();
    await step('Ability Scores');
    await main().getByRole('button', { name: /^Standard Array/ }).click();
    await step('Class Choices');
    await chip(group(/^Weapon Mastery/), /^Rapier/);
    await chip(group(/^Weapon Mastery/), /^Shortbow/);
    await chip(group(/^Level 1 · Expertise/), 'Stealth');
    await chip(group(/^Level 1 · Expertise/), 'Perception');
    const four = main().getByRole('region', { name: 'Level 4' });
    await chip(group('Ability Score Improvement', four), '+2 To One');
    await chip(group('Pick One', four), /^Dexterity/);
    const six = main().getByRole('region', { name: 'Level 6' });
    await chip(group(/^Expertise/, six), 'Acrobatics');
    await chip(group(/^Expertise/, six), 'Investigation');
    // Level 3's hit die, rolled at the table and typed in.
    await main().getByRole('textbox', { name: 'Level 3 hit die roll' }).fill('6');
    await step('Review');
    await main().getByText('Stealth (Expertise)').waitFor();
    await main().getByRole('button', { name: 'Create Character' }).click();
    await t.saved();

    const nim = pc('Nim Quickfoot');
    assert.equal(nim.ruleset, 'srd-5.2');
    assert.equal(nim.level, 6);
    assert.equal(nim.subclass, 'Thief');
    assert.deepEqual(nim.expertise, ['Stealth', 'Perception', 'Acrobatics', 'Investigation']);
    assert.deepEqual(nim.masteries, ['Rapier', 'Shortbow']);
    // The standard array's 15 in Dexterity for a rogue, the Criminal background's +1, then +2 at 4.
    assert.equal(nim.abilities.dex, 18);
    assert.ok(nim.traits.some((f: any) => f.name === 'Uncanny Dodge'), 'level 5’s feature');
    // On the sheet: Expertise shows in the skill bonus, the masteries under the attacks.
    await main().getByRole('region', { name: 'Weapon Mastery' }).getByText('2 of 2').waitFor();
  });

  test('a 2024 cleric with Thaumaturge: one more cantrip, Wisdom on Arcana and Religion', async () => {
    await start('Sister Oriel', 1, /^Cleric/, ['History', 'Insight']);
    await step('Class Choices');
    await chip(group('Divine Order'), 'Thaumaturge');
    await step('Spells');
    await main().getByText(/^Cantrips · 0 \/ 4$/).waitFor();
    await main().getByRole('button', { name: 'Skip, Fill In The Sheet' }).click();
    await t.saved();

    const oriel = pc('Sister Oriel');
    const order = oriel.traits.find((f: any) => f.name === 'Divine Order');
    assert.equal(order.choice, 'Thaumaturge');
    assert.deepEqual(order.skillBonus, { skills: ['Arcana', 'Religion'], ability: 'wis', min: 1 });
    const wis = Math.max(1, Math.floor((oriel.abilities.wis - 10) / 2));
    await main().getByText(`+${wis} Divine Order`).first().waitFor();
  });

  test('every pick skipped, then set by hand on the sheet: Expertise, a mastery, the order, Armor Class', async () => {
    await start('Pell Dunmore', 1, /^Fighter/, ['Athletics', 'Perception']);
    await main().getByRole('button', { name: 'Skip, Fill In The Sheet' }).click();
    await t.saved();
    assert.equal(pc('Pell Dunmore').masteries, undefined, 'none picked');
    assert.deepEqual(pc('Pell Dunmore').expertise, []);

    await t.win.getByRole('button', { name: 'Locked' }).click();
    await main().getByRole('button', { name: 'Athletics proficiency' }).click();
    await main().getByRole('region', { name: 'Weapon Mastery' }).getByRole('button', { name: /^Longsword · Sap/ }).click();
    await t.win.getByRole('textbox', { name: 'Armor class' }).fill('19');
    await t.win.getByRole('button', { name: 'Unlocked' }).click();
    await t.saved();
    assert.deepEqual(pc('Pell Dunmore').expertise, ['Athletics']);
    assert.deepEqual(pc('Pell Dunmore').masteries, ['Longsword']);
    assert.equal(pc('Pell Dunmore').ac, 19);

    // Locked, one mastery swapped after a Long Rest.
    const mastery = main().getByRole('region', { name: 'Weapon Mastery' });
    await mastery.getByRole('button', { name: 'Swap One (Long Rest)' }).click();
    await mastery.getByRole('button', { name: /^Longsword · Sap/ }).click();
    await mastery.getByRole('button', { name: /^Greatsword · Graze/ }).click();
    await t.saved();
    assert.deepEqual(pc('Pell Dunmore').masteries, ['Greatsword']);

    // A cleric made without an order picks it on the feature.
    await start('Brother Hale', 1, /^Cleric/, ['History', 'Insight']);
    await main().getByRole('button', { name: 'Skip, Fill In The Sheet' }).click();
    await t.saved();
    assert.equal(pc('Brother Hale').traits.find((f: any) => f.name === 'Divine Order').choice, undefined);
    await go(t.win, '/sheet/features');
    await chip(group('Divine Order role'), 'Protector');
    await t.saved();
    assert.equal(pc('Brother Hale').traits.find((f: any) => f.name === 'Divine Order').choice, 'Protector');
    assert.match(pc('Brother Hale').proficiencies, /Martial Weapons, Heavy Armor \(Protector\)/);
    // And taken off again.
    await chip(group('Divine Order role'), 'Protector');
    await t.saved();
    assert.doesNotMatch(pc('Brother Hale').proficiencies, /Protector/);
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
