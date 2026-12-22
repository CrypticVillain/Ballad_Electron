/**
 * Multiclassing (Player view, the Sunken Lantern sample): a character of one
 * class levels up just as before; Wren, a 1st-level wizard, takes up the rogue
 * by leveling up (the monk's prerequisites stop them until the table ignores
 * them), then goes up in the wizard; their sheet shows both classes, the
 * wizard's spellcasting, hit dice by size and features by class.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { choose, go, launch, live, role, section, type Launched } from './app';

describe('Multiclass', () => {
  let t: Launched;
  before(async () => {
    t = await launch();
    await section(t.win, 'Tabletop');
    await role(t.win, 'player');
  });
  after(() => t.close());

  const main = () => t.win.locator('main');
  const dialog = () => t.win.getByRole('dialog');
  const pc = (name: string) => live<any>(t.vault().pcs).find((p) => p.name === name);
  const steps = async () => (await dialog().getByRole('navigation', { name: 'Steps' }).getByRole('button').allTextContents()).map((s) => s.replace(/^\d+/, '').trim());
  const next = () => dialog().getByRole('button', { name: /^Next:/ }).click();

  test('a character of one class levels up as before, and has hit dice to spend', async () => {
    await go(t.win, '/');
    await choose(t.win, 'The character you play', 'Kael Thorn');
    const before = pc('Kael Thorn');
    await main().getByRole('button', { name: 'Level up' }).click();
    await dialog().getByText('Kael Thorn, Fighter 3 → 4.').waitFor();
    // A 2024 fighter's Weapon Mastery goes from 3 to 4 at level 4: one more to pick (left for the sheet here).
    assert.deepEqual(await steps(), ['Hit Points', 'Features', 'Weapon Mastery', 'Ability Scores', 'Review']);
    await next();
    await next();
    await next();
    await dialog().getByRole('button', { name: /Strength/ }).click();
    await dialog().getByRole('button', { name: /Dexterity/ }).click();
    await next();
    await dialog().getByRole('button', { name: 'Level Up' }).click();
    await t.saved();
    const after = pc('Kael Thorn');
    assert.equal(after.level, 4);
    assert.equal(after.classes, undefined, 'still one class');
    assert.equal(after.pact, undefined);
    assert.equal(after.hitDiceUsed, undefined);
    assert.equal(after.className, 'Fighter');
    assert.equal(after.hp.max, before.hp.max + 8, 'the d10’s average plus Constitution');
    assert.deepEqual([after.abilities.str, after.abilities.dex], [17, 14]);
    assert.equal(await main().getByRole('textbox', { name: 'Class', exact: true }).inputValue(), 'Fighter');
    // One pool of hit dice, as many as their level: one spent, then a long rest gives half back.
    const dice = main().getByRole('group', { name: 'Hit dice' });
    assert.equal(await dice.getByLabel('d10 hit dice left').innerText(), '4/4');
    await dice.getByRole('button', { name: 'Spend a d10 hit die' }).click();
    await dice.getByLabel('d10 hit dice left').filter({ hasText: '3/4' }).waitFor();
    await t.saved();
    assert.deepEqual(pc('Kael Thorn').hitDiceUsed, { 10: 1 });
  });

  test('Wren takes up the rogue by leveling up; the monk needs what they haven’t got', async () => {
    await choose(t.win, 'The character you play', 'Wren Ashdown');
    await main().getByRole('button', { name: 'Level up' }).click();
    await dialog().getByRole('button', { name: 'Add Another Class' }).click();
    assert.equal((await steps())[0], 'Class');
    // Wisdom 12: no monk, unless the table ignores the prerequisites.
    const monk = dialog().getByRole('button', { name: /^Monk/ });
    assert.equal(await monk.getAttribute('aria-disabled'), 'true');
    await dialog().getByRole('checkbox', { name: /Ignore the ability score prerequisites/ }).click();
    assert.equal(await monk.getAttribute('aria-disabled'), null);
    await dialog().getByRole('checkbox', { name: /Ignore the ability score prerequisites/ }).click();
    await dialog().getByRole('button', { name: /^Rogue/ }).click();
    // A 2024 rogue's first level brings Expertise and Weapon Mastery, taken up as a second class too.
    assert.deepEqual(await steps(), ['Class', 'Hit Points', 'Proficiencies', 'Features', 'Expertise', 'Weapon Mastery', 'Review']);
    await next();
    await dialog().getByText('Wren Ashdown takes up Rogue (level 2 in all).', { exact: false }).waitFor();
    await next();
    await dialog().getByRole('group', { name: 'Pick a skill' }).getByRole('button', { name: 'Stealth' }).click();
    await next();
    await dialog().getByText('Sneak Attack', { exact: true }).waitFor();
    await next();
    // Expertise in the skill the rogue just gave them; the masteries left for the sheet.
    await dialog().getByRole('group', { name: 'Expertise picks' }).getByRole('button', { name: 'Stealth' }).click();
    await next();
    await next();
    await dialog().getByRole('button', { name: 'Level Up' }).click();
    await t.saved();

    const wren = pc('Wren Ashdown');
    assert.equal(wren.level, 2);
    assert.equal(wren.className, 'Wizard', 'the first class stays in the sheet’s own fields');
    assert.deepEqual(wren.classes.map((c: any) => [c.className, c.level, c.hitDie]), [['Wizard', 1, 6], ['Rogue', 1, 8]]);
    assert.equal(wren.hp.max, 7 + 6, 'the d8’s average plus Constitution, not its most');
    assert.ok(wren.skills.includes('Stealth'));
    assert.deepEqual(wren.expertise, ['Stealth']);
    assert.match(wren.proficiencies, /Rogue: Light Armor, Thieves' Tools$/);
    assert.deepEqual(wren.saves, ['int', 'wis'], 'no new saving throws');
    assert.ok(wren.traits.some((f: any) => f.name === 'Sneak Attack' && f.source === 'Rogue'));
    assert.deepEqual(wren.slots[0], [2, 0], 'the wizard’s own table');
    assert.ok(wren.spells.every((s: any) => s.className === 'Wizard'), 'their spells are the wizard’s');
  });

  test('the sheet shows both classes, the wizard’s spellcasting, hit dice by size and features by class', async () => {
    const plate = main().getByRole('region', { name: 'Who they are' });
    assert.equal(await plate.getByRole('textbox', { name: 'Class', exact: true }).inputValue(), 'Wizard 1 / Rogue 1');
    const dice = main().getByRole('group', { name: 'Hit dice' });
    assert.equal(await dice.locator('[aria-label="d8 hit dice left"]').textContent(), '1/1');
    assert.equal(await dice.locator('[aria-label="d6 hit dice left"]').textContent(), '1/1');
    await dice.getByRole('button', { name: 'Spend a d8 hit die' }).click();
    await t.saved();
    assert.deepEqual(pc('Wren Ashdown').hitDiceUsed, { 8: 1 });

    await main().getByRole('link', { name: 'Features & Traits' }).click();
    await main().getByText('Rogue 1', { exact: true }).waitFor();
    await main().getByText('Wizard 1', { exact: true }).waitFor();
    await main().getByRole('link', { name: 'Spells' }).click();
    // Intelligence 16 and a proficiency bonus of +2: DC 13.
    assert.equal(await main().locator('[aria-label="Wizard spell save DC"]').textContent(), '13');
  });

  test('the next level goes in the wizard: its spells and slots, by its own level', async () => {
    await main().getByRole('button', { name: 'Level up' }).click();
    assert.equal((await steps())[0], 'Class', 'a multiclass character picks the class first');
    await dialog().getByRole('button', { name: /^Wizard 1 → 2/ }).click();
    await next();
    await dialog().getByText('Wren Ashdown, Wizard 1 → 2 (level 3 in all).', { exact: false }).waitFor();
    // Hit points, then a wizard 2's features (Arcane Tradition: the SRD's Evocation), then spells.
    while ((await dialog().getByRole('button', { name: /^Next:/ }).count()) > 0) await next();
    await dialog().getByRole('button', { name: 'Level Up' }).click();
    await t.saved();
    const wren = pc('Wren Ashdown');
    assert.equal(wren.level, 3);
    assert.deepEqual(wren.classes.map((c: any) => [c.className, c.level]), [['Wizard', 2], ['Rogue', 1]]);
    assert.deepEqual(wren.slots[0], [3, 0], 'a wizard 2’s slots, not a 3rd-level caster’s');
    assert.equal(wren.slots[1][0], 0);
    assert.equal(await main().getByRole('region', { name: 'Who they are' }).getByRole('textbox', { name: 'Class', exact: true }).inputValue(), 'Wizard 2 / Rogue 1');
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
