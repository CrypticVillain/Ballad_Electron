/**
 * Classes by ruleset (lib/rulesets: srd52/classes.ts, warlock.ts): a 2024
 * warlock made in a 2024 campaign and leveled to 11 through Level Up (its
 * invocations from level 2, one swapped, Pact of the Blade as an invocation,
 * the Mystic Arcanum at 11), then at Play's table: Eldritch Blast's three
 * beams, each its own attack and damage with Agonizing Blast's Charisma, the
 * arcanum cast without a slot and back after a long rest. And a 2014 warlock,
 * in no campaign, to level 3: two invocations at 2, a Pact Boon at 3.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { choose, go, launch, live, newWindow, openWorldMenu, role, section, type Launched } from './app';

describe('Classes 2024', () => {
  let t: Launched;
  let play: Page | undefined;
  before(async () => {
    t = await launch();
    await section(t.win, 'Tabletop');
    await role(t.win, 'gm');
  });
  after(() => t.close());

  const main = () => t.win.locator('main');
  const dialog = () => t.win.getByRole('dialog');
  const pc = (name: string) => live<any>(t.vault().pcs).find((p) => p.name === name);
  const named = (name: string, feature: string) => pc(name).traits.find((f: any) => f.name === feature);

  /** The character creator: a name, a campaign (or none, and a ruleset), the warlock, Eldritch Blast; then Skip. */
  async function create(name: string, campaign: string, ruleset?: string) {
    await go(t.win, '/create');
    await t.win.getByRole('textbox', { name: 'Character name' }).fill(name);
    await choose(t.win, 'Campaign', campaign);
    if (ruleset) await choose(t.win, 'Ruleset', ruleset);
    const steps = main().getByRole('navigation', { name: 'Steps' });
    await steps.getByRole('button', { name: /Class/ }).click();
    await main().getByRole('button', { name: /^Warlock/ }).click();
    await steps.getByRole('button', { name: /Spells/ }).click();
    await main().getByRole('button', { name: 'Eldritch Blast', exact: true }).click();
    await main().getByRole('button', { name: 'Skip, Fill In The Sheet' }).click();
    await t.saved();
  }

  /** One level through Level Up's steps, picking what's asked for where it's asked. */
  async function levelUp(picks: { invocations?: string[]; swap?: string; arcanum?: string; boon?: string } = {}) {
    await main().getByRole('button', { name: 'Level up' }).click();
    const seen: string[] = [];
    for (;;) {
      const step = (await dialog().getByRole('navigation', { name: 'Steps' }).locator('[aria-current="step"]').innerText()).replace(/^\d+/, '').trim();
      seen.push(step);
      if (step === 'Invocations') {
        if (picks.swap) await dialog().getByRole('group', { name: 'Invocations they have' }).getByRole('button', { name: picks.swap }).click();
        for (const n of picks.invocations ?? []) await dialog().getByRole('group', { name: 'Invocations to pick' }).getByRole('button', { name: n, exact: true }).click();
      }
      if (step === 'Pact Boon') await dialog().getByRole('group', { name: 'Pact Boons' }).getByRole('button', { name: picks.boon }).click();
      if (step === 'Mystic Arcanum') await dialog().getByRole('group', { name: /Warlock Spells$/ }).getByRole('button', { name: picks.arcanum, exact: true }).click();
      if (step === 'Ability Scores') {
        await dialog().getByRole('button', { name: /Charisma/ }).click();
        await dialog().getByRole('button', { name: /Constitution/ }).click();
      }
      const next = dialog().getByRole('button', { name: /^Next:/ });
      if (!(await next.count())) break;
      await next.click();
    }
    await dialog().getByRole('button', { name: 'Level Up' }).click();
    await dialog().waitFor({ state: 'detached' });
    await t.saved();
    return seen;
  }

  test('a 2024 warlock: made in a 2024 campaign, leveled to 11 with invocations and a Mystic Arcanum', async () => {
    await openWorldMenu(t.win);
    await t.win.getByRole('menuitem', { name: 'New Campaign…' }).click();
    const create2024 = t.win.getByRole('dialog', { name: 'New Campaign' });
    await create2024.getByRole('textbox', { name: 'Name' }).fill('Ember Road');
    await create2024.getByRole('button', { name: 'Create Campaign' }).click();
    await create2024.waitFor({ state: 'detached' });
    await t.saved();

    await role(t.win, 'player');
    await create('Vex Hollow', 'Ember Road');
    assert.equal(pc('Vex Hollow').ruleset, 'srd-5.2');
    assert.ok(pc('Vex Hollow').spells.some((s: any) => s.name === 'Eldritch Blast'));

    // Level 2: three invocations (none yet), Pact of the Blade among them; Agonizing Blast needs a damaging cantrip, which they have.
    const two = await levelUp({ invocations: ['Pact of the Blade', 'Armor of Shadows', 'Agonizing Blast'] });
    assert.ok(two.includes('Invocations'));
    assert.deepEqual(named('Vex Hollow', 'Agonizing Blast').choice, 'Eldritch Blast');
    assert.equal(named('Vex Hollow', 'Armor of Shadows').spell, 'Mage Armor');
    assert.deepEqual(pc('Vex Hollow').pact, { level: 1, max: 2, used: 0 });
    assert.ok(named('Vex Hollow', 'Magical Cunning').uses);
    // Thirsting Blade needs level 5: it can't be picked yet.
    await main().getByRole('button', { name: 'Level up' }).click();
    for (let i = 0; i < 2; i++) await dialog().getByRole('button', { name: /^Next:/ }).click();
    if ((await dialog().getByRole('navigation', { name: 'Steps' }).locator('[aria-current="step"]').innerText()).includes('Invocations')) {
      assert.equal(await dialog().getByRole('button', { name: 'Thirsting Blade', exact: true }).getAttribute('aria-disabled'), 'true');
      await dialog().getByText('Needs warlock level 5').first().waitFor();
    }
    await t.win.keyboard.press('Escape');
    await dialog().waitFor({ state: 'detached' });

    await levelUp(); // 3: the Fiend Patron
    assert.ok(pc('Vex Hollow').subclass, 'a patron');
    await levelUp(); // 4
    await levelUp({ invocations: ['Thirsting Blade', 'Eldritch Spear'] }); // 5
    await levelUp(); // 6
    await levelUp({ invocations: ["Devil's Sight"] }); // 7
    await levelUp(); // 8
    // 9: Devil's Sight swapped for One with Shadows, and a new one.
    await levelUp({ swap: "Devil's Sight", invocations: ['One with Shadows', 'Whispers of the Grave'] });
    await levelUp(); // 10
    const eleven = await levelUp({ arcanum: 'Circle of Death' });
    assert.ok(eleven.includes('Mystic Arcanum'));

    const vex = pc('Vex Hollow');
    assert.equal(vex.level, 11);
    const invocations = vex.traits.filter((f: any) => f.source === 'Eldritch Invocation').map((f: any) => f.name).sort();
    assert.deepEqual(invocations, ['Agonizing Blast', 'Armor of Shadows', 'Eldritch Spear', 'One with Shadows', 'Pact of the Blade', 'Thirsting Blade', 'Whispers of the Grave'], 'seven at level 11');
    assert.deepEqual(vex.pact, { level: 5, max: 3, used: 0 });
    const arcanum = named('Vex Hollow', 'Mystic Arcanum (Level 6)');
    assert.equal(arcanum.spell, 'Circle of Death');
    assert.deepEqual(arcanum.uses, { max: 1, used: 0, reset: 'long' });
    // The sheet shows it, with a Cast button.
    await main().getByRole('link', { name: 'Features & Traits' }).click();
    await main().getByRole('button', { name: 'Cast Circle of Death (Mystic Arcanum (Level 6))' }).waitFor();
  });

  test('at the table: Eldritch Blast’s three beams with Agonizing Blast; the arcanum cast without a slot, back after a long rest', async () => {
    await section(t.win, 'Play');
    await t.win.getByRole('button', { name: 'Open Play: Ember Road' }).click();
    play = await newWindow(t);
    play.setDefaultTimeout(15_000);
    await play.getByRole('button', { name: 'Sheet', exact: true }).click();
    const sheet = play.getByRole('complementary', { name: 'Sheet' });
    await sheet.getByRole('tab', { name: 'spells' }).click();
    await sheet.getByRole('button', { name: 'Cast Eldritch Blast' }).click();
    const card = async (title: string) => {
      for (let i = 0; i < 50; i++) {
        const found = live<any>(t.vault().tableLog ?? {}).filter((e) => e.kind === 'card' && e.card.title === title).at(-1);
        if (found) return found.card;
        await t.win.waitForTimeout(100);
      }
      throw new Error(`No ${title} card`);
    };
    const blast = await card('Eldritch Blast');
    // Agonizing Blast: their Charisma modifier on each beam.
    assert.deepEqual(blast.rolls.map((r: any) => r.label.replace('Critical ', '')), ['Beam 1: Ranged Spell Attack', 'Beam 1: Damage', 'Beam 2: Ranged Spell Attack', 'Beam 2: Damage', 'Beam 3: Ranged Spell Attack', 'Beam 3: Damage']);
    const cha = Math.floor((pc('Vex Hollow').abilities.cha - 10) / 2);
    for (const r of blast.rolls.filter((x: any) => /Damage$/.test(x.label) && !x.crit)) assert.equal(r.expression, `1d10+${cha}`);
    assert.equal(blast.facts.find((f: any) => f.label === 'Range').value, `${120 + 30 * 11} feet`, 'Eldritch Spear');

    await sheet.getByRole('button', { name: 'Cast Circle of Death (Mystic Arcanum (Level 6))' }).click();
    const death = await card('Circle of Death');
    assert.match(death.subtitle, /Mystic Arcanum/);
    for (let i = 0; i < 50 && named('Vex Hollow', 'Mystic Arcanum (Level 6)').uses.used !== 1; i++) await t.win.waitForTimeout(100);
    assert.equal(named('Vex Hollow', 'Mystic Arcanum (Level 6)').uses.used, 1);
    assert.equal(pc('Vex Hollow').pact.used, 0, 'no Pact Magic slot spent');
    assert.equal(await sheet.getByRole('button', { name: 'Cast Circle of Death (Mystic Arcanum (Level 6))' }).isDisabled(), true);

    await sheet.getByRole('tab', { name: 'actions' }).click();
    await sheet.getByRole('button', { name: 'Long Rest' }).click();
    for (let i = 0; i < 50 && named('Vex Hollow', 'Mystic Arcanum (Level 6)').uses.used !== 0; i++) await t.win.waitForTimeout(100);
    assert.equal(named('Vex Hollow', 'Mystic Arcanum (Level 6)').uses.used, 0);
    await play.close();
    play = undefined;
  });

  test('a 2014 warlock: two invocations at 2 (Agonizing Blast on Eldritch Blast), a Pact Boon at 3', async () => {
    await section(t.win, 'Tabletop');
    await role(t.win, 'player');
    await create('Ossian Vale', 'No Campaign', '5e 2014 Rules (SRD 5.1)');
    assert.equal(pc('Ossian Vale').ruleset, 'srd-5.1');
    const two = await levelUp({ invocations: ['Agonizing Blast', 'Armor of Shadows'] });
    assert.ok(two.includes('Invocations'));
    assert.equal(named('Ossian Vale', 'Agonizing Blast').choice, 'Eldritch Blast');
    const three = await levelUp({ boon: 'Pact of the Chain' });
    assert.ok(three.includes('Pact Boon'));
    const ossian = pc('Ossian Vale');
    assert.equal(named('Ossian Vale', 'Pact of the Chain').source, 'Pact Boon');
    assert.equal(named('Ossian Vale', 'Pact Boon'), undefined, 'the boon picked in its place');
    assert.ok(ossian.spells.some((s: any) => s.name === 'Find Familiar'), 'the Chain’s familiar');
    assert.deepEqual(ossian.pact, { level: 2, max: 2, used: 0 });
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
