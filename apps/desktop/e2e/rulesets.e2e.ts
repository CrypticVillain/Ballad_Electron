/**
 * Rulesets (lib/rulesets): the Sunken Lantern sample plays by the 2014 rules;
 * New Campaign starts on the 2024 rules and can pick the 2014 ones; Edit
 * Campaign and Campaign Home's plate change a campaign's ruleset, asking first
 * (its characters aren't converted); the world menu shows the short label; a
 * character made in no campaign picks its own ruleset, one made in a campaign
 * takes the campaign's.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { choose, go, launch, live, openWorldMenu, rail, role, section, type Launched } from './app';

describe('Rulesets', () => {
  let t: Launched;
  before(async () => {
    t = await launch();
    await section(t.win, 'Tabletop');
    await role(t.win, 'gm');
  });
  after(() => t.close());

  const main = () => t.win.locator('main');
  const world = (name: string) => live<any>(t.vault().worlds).find((w) => w.section === 'tabletop' && w.name === name);
  const pc = (name: string) => live<any>(t.vault().pcs).find((p) => p.name === name);
  const confirm = () => t.win.getByRole('alertdialog');

  test('the sample campaign and its characters are under the 2014 rules, shown on the plate and in the world menu', async () => {
    const lantern = world('The Sunken Lantern');
    assert.equal(lantern.tabletop.ruleset, 'srd-5.1');
    assert.ok(live<any>(t.vault().pcs).every((p) => p.ruleset === 'srd-5.1'));
    await rail(t.win, 'Campaign Home');
    assert.equal(await main().getByRole('combobox', { name: 'Ruleset' }).innerText(), '5E 2014');
    await openWorldMenu(t.win);
    await t.win.getByRole('menu').getByText('GM View · 5e 2014').waitFor();
    await t.win.keyboard.press('Escape');
  });

  test('New Campaign: the 2024 rules to start, or the 2014 ones', async () => {
    const create = async (name: string, ruleset?: string) => {
      await openWorldMenu(t.win);
      await t.win.getByRole('menuitem', { name: 'New Campaign…' }).click();
      const dialog = t.win.getByRole('dialog', { name: 'New Campaign' });
      await dialog.getByRole('textbox', { name: 'Name' }).fill(name);
      assert.equal(await dialog.getByRole('combobox', { name: 'Ruleset' }).innerText(), '5e 2024 Rules (SRD 5.2)');
      if (ruleset) await choose(t.win, 'Ruleset', ruleset);
      await dialog.getByRole('button', { name: 'Create Campaign' }).click();
      await dialog.waitFor({ state: 'detached' });
      await t.saved();
    };
    await create('Ember Road');
    assert.equal(world('Ember Road').tabletop.ruleset, 'srd-5.2');
    await create('Old Lanterns', '5e 2014 Rules (SRD 5.1)');
    assert.equal(world('Old Lanterns').tabletop.ruleset, 'srd-5.1');
  });

  test('Edit Campaign: a new ruleset asks first, saying its characters aren’t converted; Cancel keeps it', async () => {
    const edit = async () => {
      await openWorldMenu(t.win);
      await t.win.getByRole('menuitem', { name: 'Edit Campaign…' }).click();
      const dialog = t.win.getByRole('dialog', { name: 'Edit Campaign' });
      await choose(t.win, 'Ruleset', '5e 2024 Rules (SRD 5.2)');
      await dialog.getByRole('button', { name: 'Save' }).click();
      await confirm().getByText(/aren’t converted/).waitFor();
      return dialog;
    };
    // Old Lanterns is open (just made).
    let dialog = await edit();
    await confirm().getByRole('button', { name: 'Cancel' }).click();
    await t.saved();
    assert.equal(world('Old Lanterns').tabletop.ruleset, 'srd-5.1');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'detached' });

    dialog = await edit();
    await confirm().getByRole('button', { name: 'Change Ruleset' }).click();
    await dialog.waitFor({ state: 'detached' });
    await t.saved();
    assert.equal(world('Old Lanterns').tabletop.ruleset, 'srd-5.2');
  });

  test('Campaign Home’s plate changes it too, asking first', async () => {
    await rail(t.win, 'Campaign Home');
    await choose(t.win, 'Ruleset', '5e 2014');
    await confirm().getByRole('button', { name: 'Change Ruleset' }).click();
    await t.saved();
    assert.equal(world('Old Lanterns').tabletop.ruleset, 'srd-5.1');
    assert.equal(await main().getByRole('combobox', { name: 'Ruleset' }).innerText(), '5E 2014');
  });

  test('a character in no campaign picks their own ruleset; one in a campaign takes the campaign’s', async () => {
    await role(t.win, 'player');
    await go(t.win, '/create');
    await t.win.getByRole('textbox', { name: 'Character name' }).fill('Ivo Marsh');
    await choose(t.win, 'Campaign', 'No Campaign');
    assert.equal(await main().getByRole('combobox', { name: 'Ruleset' }).innerText(), '5e 2024 Rules (SRD 5.2)');
    await choose(t.win, 'Ruleset', '5e 2014 Rules (SRD 5.1)');
    await main().getByRole('button', { name: 'Skip, Fill In The Sheet' }).click();
    await t.saved();
    assert.equal(pc('Ivo Marsh').ruleset, 'srd-5.1');
    assert.equal(pc('Ivo Marsh').worldId, null);

    await go(t.win, '/create');
    await t.win.getByRole('textbox', { name: 'Character name' }).fill('Tess Ember');
    await choose(t.win, 'Campaign', 'Ember Road');
    await main().getByText('5e 2024 Rules (SRD 5.2) (the campaign’s)').waitFor();
    assert.equal(await main().getByRole('combobox', { name: 'Ruleset' }).count(), 0);
    await main().getByRole('button', { name: 'Skip, Fill In The Sheet' }).click();
    await t.saved();
    assert.equal(pc('Tess Ember').ruleset, 'srd-5.2');
    assert.equal(pc('Tess Ember').worldId, world('Ember Road').id);
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
