/**
 * Building a character's class picks (lib/rulesets/building.ts): a 2024
 * rogue made at level 6 in the creator, with Expertise at 1 and 6, an
 * improvement at 4 and the weapons they master; a 2024 cleric with the
 * Thaumaturge order (one more cantrip, Wisdom on Arcana and Religion); and
 * every pick skipped, then set by hand on the sheet (Expertise, a mastery,
 * the order, Armor Class). A 2014 red dragonborn's Draconic Ancestry picked
 * in the creator and changed on the sheet; a 2024 warlock made at level 11
 * with its invocations, Mystic Arcanum and each level's spells; and a
 * dragonborn ranger and a warlock with every pick skipped, then the
 * ancestry, Deft Explorer's languages, an invocation, the arcanum's spell
 * and a spell set by hand. A 2014 ranger made at level 6 with two favored
 * enemies and a terrain, and their options on the sheet's checks; another
 * with them skipped, then set on the features' cards (with Undo).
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

  test('a 2014 red dragonborn: the ancestry picked in the creator gives fire resistance; changed on the sheet', async () => {
    await go(t.win, '/create');
    await t.win.getByRole('textbox', { name: 'Character name' }).fill('Kriv Ashscale');
    await choose(t.win, 'Campaign', 'No Campaign');
    await choose(t.win, 'Ruleset', '5e 2014 Rules (SRD 5.1)');
    await step('Species');
    await main().getByRole('button', { name: /^Dragonborn/ }).click();
    await chip(group('Draconic Ancestry'), /^Red Fire · 15 ft\. cone, Dex/);
    await step('Class');
    await main().getByRole('button', { name: /^Fighter/ }).click();
    await main().getByRole('button', { name: 'Skip, Fill In The Sheet' }).click();
    await t.saved();

    const kriv = pc('Kriv Ashscale');
    assert.equal(kriv.ruleset, 'srd-5.1');
    assert.equal(kriv.lineageId, 'red');
    const text = (name: string) => pc('Kriv Ashscale').traits.find((f: any) => f.name === name).text as string;
    assert.match(text('Damage Resistance'), /Draconic Ancestry: Red \(Fire\)\.$/);
    assert.match(text('Breath Weapon'), /Red dragon: Fire damage, 15 ft\. cone, Dexterity saving throw\.$/);

    // On the sheet: the dragon on the feature, and the words.
    await go(t.win, '/sheet/features');
    const dragon = group('Draconic Ancestry dragon');
    assert.equal(await dragon.getByRole('button', { name: 'Red', exact: true }).getAttribute('aria-pressed'), 'true');
    await main().getByText('Red dragon: Fire damage, 15 ft. cone, Dexterity saving throw.').first().waitFor();
    await chip(dragon, 'Silver');
    await t.saved();
    assert.equal(pc('Kriv Ashscale').lineageId, 'silver');
    assert.match(text('Breath Weapon'), /Silver dragon: Cold damage, 15 ft\. cone, Constitution saving throw\.$/);
    assert.doesNotMatch(text('Damage Resistance'), /Red/);
  });

  test('a 2024 warlock made at level 11: an invocation at 1, more as the table gives them, a Mystic Arcanum, each level’s spells', async () => {
    await start('Mara Quill', 11, /^Warlock/, ['Arcana', 'Deception']);
    await step('Spells');
    await main().getByText(/^Cantrips · 0 \/ 2$/).waitFor();
    await main().getByRole('button', { name: 'Eldritch Blast', exact: true }).click();
    await step('Class Choices');
    const first = main().getByRole('region', { name: 'Eldritch Invocations at 1st level' });
    await first.getByRole('button', { name: 'Pact of the Blade', exact: true }).click();
    const level = (n: number) => main().getByRole('region', { name: `Level ${n}`, exact: true });
    // Level 2: two more (three known), Agonizing Blast on the Eldritch Blast they know.
    const two = level(2).getByRole('region', { name: 'Eldritch Invocations' });
    await two.getByRole('button', { name: 'Agonizing Blast', exact: true }).click();
    await two.getByRole('button', { name: 'Armor of Shadows', exact: true }).click();
    // Thirsting Blade needs level 5: offered at 5, not before.
    assert.equal(await two.getByRole('button', { name: 'Thirsting Blade', exact: true }).getAttribute('aria-disabled'), 'true');
    await level(5).getByRole('region', { name: 'Eldritch Invocations' }).getByRole('button', { name: 'Thirsting Blade', exact: true }).click();
    // Level 2's new spell, up to the level the table gives.
    await level(2).getByRole('region', { name: 'New Spells' }).getByRole('button', { name: 'Hellish Rebuke', exact: true }).click();
    // Level 11: the arcanum, a level 6 warlock spell.
    await level(11).getByRole('group', { name: 'Level 6 Warlock Spells' }).getByRole('button', { name: 'Circle of Death', exact: true }).click();
    await step('Review');
    await main().getByRole('button', { name: 'Create Character' }).click();
    await t.saved();

    const mara = pc('Mara Quill');
    assert.equal(mara.ruleset, 'srd-5.2');
    assert.equal(mara.level, 11);
    const invocations = mara.traits.filter((f: any) => f.source === 'Eldritch Invocation');
    assert.deepEqual(invocations.map((f: any) => f.name).sort(), ['Agonizing Blast', 'Armor of Shadows', 'Pact of the Blade', 'Thirsting Blade']);
    assert.equal(invocations.find((f: any) => f.name === 'Agonizing Blast').choice, 'Eldritch Blast');
    const arcanum = mara.traits.find((f: any) => f.name === 'Mystic Arcanum (Level 6)');
    assert.equal(arcanum.spell, 'Circle of Death');
    assert.deepEqual(mara.pact, { level: 5, max: 3, used: 0 });
    assert.ok(mara.spells.some((s: any) => s.name === 'Hellish Rebuke' && s.className === 'Warlock'));
    await go(t.win, '/sheet/features');
    await main().getByRole('button', { name: 'Cast Circle of Death (Mystic Arcanum (Level 6))' }).waitFor();
  });

  test('every pick skipped, then set by hand: a dragonborn’s ancestry, Deft Explorer’s languages, an invocation, the arcanum’s spell, a spell', async () => {
    await start('Wren Talloway', 2, /^Ranger/, ['Survival', 'Perception', 'Stealth']);
    await step('Species');
    await main().getByRole('button', { name: /^Dragonborn/ }).click();
    await step('Class Choices');
    await main().getByRole('region', { name: 'Deft Explorer languages' }).waitFor();
    await main().getByRole('button', { name: 'Skip, Fill In The Sheet' }).click();
    await t.saved();
    const tamsin = pc('Wren Talloway');
    assert.equal(tamsin.lineageId, undefined, 'no ancestry picked');
    // Only the species step's languages (Common and two): Deft Explorer's two weren't picked.
    const line = /^Languages: .*$/m.exec(tamsin.proficiencies)![0];
    assert.ok(line.split(',').length <= 3, `no Deft Explorer languages: ${line}`);
    assert.doesNotMatch(line, /Sylvan|Undercommon/);
    assert.ok(tamsin.traits.some((f: any) => f.name === 'Deft Explorer'), 'the feature, to read');

    await go(t.win, '/sheet/features');
    await chip(group('Draconic Ancestry dragon'), 'Red');
    await t.saved();
    assert.equal(pc('Wren Talloway').lineageId, 'red');
    assert.match(pc('Wren Talloway').traits.find((f: any) => f.name === 'Damage Resistance').text, /Draconic Ancestry: Red \(Fire\)\.$/);
    await t.win.getByRole('button', { name: 'Locked' }).click();
    const proficiencies = main().getByRole('textbox', { name: 'Proficiencies and training' });
    await proficiencies.fill(tamsin.proficiencies.replace(line, `${line}, Sylvan, Undercommon`));
    await t.win.getByRole('button', { name: 'Unlocked' }).click();
    await t.saved();
    assert.ok(pc('Wren Talloway').proficiencies.includes(`${line}, Sylvan, Undercommon`));

    // A warlock made at 11 with nothing picked: an invocation, the arcanum's spell and a spell, by hand.
    await start('Oren Vask', 11, /^Warlock/, ['Arcana', 'Deception']);
    await main().getByRole('button', { name: 'Skip, Fill In The Sheet' }).click();
    await t.saved();
    assert.deepEqual(pc('Oren Vask').traits.filter((f: any) => f.source === 'Eldritch Invocation'), []);
    assert.equal(pc('Oren Vask').traits.find((f: any) => f.name === 'Mystic Arcanum (Level 6)').spell, undefined);
    await go(t.win, '/sheet/features');
    await main().getByRole('button', { name: 'Add Feature' }).click();
    const dialog = t.win.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Search the library' }).fill('Armor of Shadows');
    await dialog.getByRole('button', { name: /^Armor of Shadows\s*Eldritch Invocation/ }).click();
    await dialog.getByRole('button', { name: 'Add Feature' }).click();
    await dialog.waitFor({ state: 'detached' });
    await main().getByRole('button', { name: 'Edit Mystic Arcanum (Level 6)' }).click({ force: true });
    await dialog.getByRole('textbox', { name: 'Spell it casts' }).fill('Circle of Death');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.waitFor({ state: 'detached' });
    await t.saved();
    const oren = pc('Oren Vask');
    const armor = oren.traits.find((f: any) => f.name === 'Armor of Shadows');
    assert.equal(armor.source, 'Eldritch Invocation');
    assert.equal(armor.spell, 'Mage Armor');
    assert.equal(oren.traits.find((f: any) => f.name === 'Mystic Arcanum (Level 6)').spell, 'Circle of Death');
    await main().getByRole('button', { name: 'Cast Circle of Death (Mystic Arcanum (Level 6))' }).waitFor();

    await go(t.win, '/sheet/spells');
    await main().getByRole('button', { name: 'Add spell' }).click();
    await dialog.getByRole('textbox', { name: 'Search the library' }).fill('Hellish Rebuke');
    await dialog.getByRole('button', { name: /^Hellish Rebuke/ }).first().click();
    await dialog.getByRole('button', { name: 'Add Spell' }).click();
    await dialog.waitFor({ state: 'detached' });
    await t.saved();
    assert.ok(pc('Oren Vask').spells.some((s: any) => s.name === 'Hellish Rebuke'));
  });

  /** The creator's first steps under the 2014 rules: a name, no campaign, the ruleset, a level, a ranger and its skills. */
  async function start2014Ranger(name: string, level: number) {
    await go(t.win, '/create');
    await t.win.getByRole('textbox', { name: 'Character name' }).fill(name);
    await choose(t.win, 'Campaign', 'No Campaign');
    await choose(t.win, 'Ruleset', '5e 2014 Rules (SRD 5.1)');
    for (let l = 1; l < level; l++) await main().getByRole('button', { name: 'More' }).click();
    await step('Class');
    await main().getByRole('button', { name: /^Ranger/ }).click();
    for (const s of ['Survival', 'Nature', 'Stealth']) await chip(group(/^Pick \d Skills$/), s);
  }
  const picksOf = (name: string, feature: RegExp) => pc(name).traits.find((f: any) => feature.test(f.name))?.picks;

  test('a 2014 ranger made at level 6: two favored enemies and a terrain; their options offered on the sheet’s checks', async () => {
    await start2014Ranger('Sable Thornwood', 6);
    await step('Class Choices');
    const one = main().getByRole('region', { name: 'Level 1 favored enemy and terrain' });
    await chip(group('Level 1 · Favored Enemy picks', one), 'Undead');
    await chip(group('Level 1 · Natural Explorer picks', one), 'Forest');
    // Level 6: two humanoid races as the second favored enemy; the second terrain left.
    const six = group('Level 6 · Favored Enemy picks', main().getByRole('region', { name: 'Level 6', exact: true }));
    await six.getByRole('textbox', { name: 'Level 6 · Favored Enemy: first humanoid race' }).fill('Gnolls');
    await six.getByRole('textbox', { name: 'Level 6 · Favored Enemy: second humanoid race' }).fill('Orcs');
    await six.getByRole('button', { name: 'Add Humanoids' }).click();
    await main().getByRole('button', { name: 'Skip, Fill In The Sheet' }).click();
    await t.saved();

    const sable = pc('Sable Thornwood');
    assert.equal(sable.ruleset, 'srd-5.1');
    assert.equal(sable.level, 6);
    assert.deepEqual(picksOf('Sable Thornwood', /^Favored Enemy/), ['Undead', 'Humanoids: Gnolls and Orcs']);
    assert.deepEqual(picksOf('Sable Thornwood', /^Natural Explorer/), ['Forest']);
    assert.equal(sable.traits.filter((f: any) => f.name.startsWith('Favored Enemy')).length, 1, 'one feature, grown to 2 types');

    // On the sheet: what they picked above the skills, each option a toggle for the next check.
    await go(t.win, '/sheet/actions');
    const options = group('Ranger roll options');
    await options.getByText('Undead, Humanoids: Gnolls and Orcs').waitFor();
    const survival = main().getByRole('button', { name: 'Roll Survival' });
    const plain = Math.floor((sable.abilities.wis - 10) / 2) + 3;
    const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
    assert.equal(await survival.textContent(), sign(plain), 'off: the plain check');
    await options.getByRole('button', { name: 'Favored Terrain · Proficiency ×2' }).click();
    await options.getByRole('button', { name: 'Favored Enemy · Advantage' }).click();
    assert.equal(await survival.textContent(), sign(plain + 3), 'the proficiency bonus once more');
    // Stealth (Dexterity) isn't one they change.
    const stealth = await main().getByRole('button', { name: 'Roll Stealth' }).textContent();
    await survival.click();
    // Used up by the roll: both off again.
    await options.getByRole('button', { name: 'Favored Enemy · Advantage', pressed: false }).waitFor();
    await options.getByRole('button', { name: 'Favored Terrain · Proficiency ×2', pressed: false }).waitFor();
    assert.equal(await survival.textContent(), sign(plain));
    assert.equal(await main().getByRole('button', { name: 'Roll Stealth' }).textContent(), stealth);
  });

  test('a 2014 ranger with its favored enemy and terrain skipped, then set on the sheet, with Undo', async () => {
    await start2014Ranger('Hollis Fenn', 6);
    await step('Class Choices');
    await main().getByRole('region', { name: 'Level 1 favored enemy and terrain' }).waitFor();
    await main().getByRole('button', { name: 'Skip, Fill In The Sheet' }).click();
    await t.saved();
    assert.equal(picksOf('Hollis Fenn', /^Favored Enemy/), undefined, 'none picked');
    assert.equal(picksOf('Hollis Fenn', /^Natural Explorer/), undefined);

    // Left off, the checks roll as they are.
    await go(t.win, '/sheet/actions');
    await group('Ranger roll options').getByText('none picked').first().waitFor();

    await go(t.win, '/sheet/features');
    const enemies = group('Enemies picks');
    await chip(enemies, 'Dragons');
    await chip(enemies, 'Fey');
    await chip(group('Terrains picks'), 'Swamp');
    await t.saved();
    assert.deepEqual(picksOf('Hollis Fenn', /^Favored Enemy/), ['Dragons', 'Fey']);
    assert.deepEqual(picksOf('Hollis Fenn', /^Natural Explorer/), ['Swamp']);
    // Taken off, then back with Undo.
    await chip(group('Terrains picks'), 'Swamp');
    await t.saved();
    assert.equal(picksOf('Hollis Fenn', /^Natural Explorer/), undefined);
    await t.win.locator('[data-sonner-toast]').filter({ hasText: 'Natural Explorer Cleared' }).getByRole('button', { name: 'Undo' }).click();
    await t.saved();
    assert.deepEqual(picksOf('Hollis Fenn', /^Natural Explorer/), ['Swamp']);
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
