/**
 * Play: the rules at the table (lib/rulesets/fighting.ts and initiative.ts,
 * play/sheet/tableRules.ts, play/table/surprise.ts), under the 2024 rules
 * the Sunken Lantern plays by. Kael is made a level 16 barbarian first (his
 * sheet edited in the vault, as Level Up would leave it): Rage all spent,
 * Persistent Rage, Great Weapon Fighting, a greataxe. Then, in Play's window:
 * a creature marked surprised at Start Combat; Persistent Rage giving Rage
 * back as Initiative is rolled, in the chat and undone there; a raging
 * attack (Rage's damage, Great Weapon Fighting, Savage Attacker, once a
 * turn); Uncanny Metabolism (his sheet given a monk's Focus too) giving Focus
 * and hit points back, and undone; the same attack from his Tabletop sheet in
 * Play Mode; and the same done by hand with Table Settings → Apply Rules
 * Automatically off.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Locator, Page } from 'playwright-core';
import { go, launch, live, newWindow, role, section, userDataDir, type Launched } from './app';

describe('Play: the rules at the table', () => {
  let t: Launched;
  let play: Page;
  const vault = () => t.vault();
  const campaign = () => live<any>(vault().worlds).find((w) => w.name === 'The Sunken Lantern');
  const scene = () => live<any>(vault().playScenes ?? {})[0];
  const kael = () => live<any>(vault().pcs).find((p) => p.name === 'Kael Thorn');
  const tokenOf = (name: string) => live<any>(vault().tokens ?? {}).find((x) => x.sceneId === scene()?.id && x.name === name);
  const trait = (name: string) => (kael().traits as any[]).find((f) => f.name === name);
  const cards = (title: RegExp) => live<any>(vault().tableLog ?? {}).filter((e) => e.kind === 'card' && title.test(e.card.title));
  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 50 && !check(); i++) await t.win.waitForTimeout(100);
  };
  let chat: Locator;
  let sheet: Locator;

  before(async () => {
    t = await launch();
    await t.saved();
    // Kael, a level 16 barbarian (2024): his Rage all spent, Persistent Rage, Great Weapon Fighting, a greataxe in both hands.
    const file = path.join(userDataDir(), 'vault', 'vault.json');
    await t.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await t.app.close().catch(() => {});
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const pc = Object.values<any>(data.pcs).find((p) => p.name === 'Kael Thorn');
    const feature = (name: string, extra: object = {}) => ({ id: `kael-${name.replace(/\W/g, '')}`, name, source: 'Barbarian', text: `${name}.`, uses: null, action: 'passive', ...extra });
    Object.assign(pc, {
      className: 'Barbarian',
      classId: 'barbarian',
      subclass: '',
      subclassId: undefined,
      level: 16,
      hitDie: 12,
      abilities: { ...pc.abilities, str: 18 },
      raging: false,
      traits: [
        ...(pc.traits ?? []).filter((f: any) => f.source === 'Feat' || /Origin|Background/.test(f.source)),
        feature('Rage', { uses: { max: 5, used: 5, reset: 'long', recover: 1 }, action: 'bonus' }),
        feature('Persistent Rage'),
        feature('Great Weapon Fighting', { source: 'Feat' }),
        // A monk's (2024) too, for Uncanny Metabolism: his Focus all spent.
        feature('Monk’s Focus', { source: 'Monk', uses: { max: 2, used: 2, reset: 'short' } }),
        feature('Uncanny Metabolism', { source: 'Monk', uses: { max: 1, used: 0, reset: 'long' }, roll: '1d6+2' }),
      ],
      hp: { ...pc.hp, current: Math.max(1, pc.hp.max - 12) },
      inventory: [{ name: 'Greataxe', qty: 1, weight: 7, equipped: true }],
      attacks: [{ name: 'Greataxe', bonus: 9, damage: '1d12+4 slashing' }],
    });
    writeFileSync(file, JSON.stringify(data));
    t = await launch(undefined, true);
    await section(t.win, 'Tabletop');
    await role(t.win, 'gm');
    assert.equal(kael().classId, 'barbarian');
    assert.ok(trait('Savage Attacker'), 'his Origin feat, from the soldier background');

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
  });
  after(() => t.close());

  test('Start Combat with a creature surprised: its Initiative with Disadvantage, the table told, the mark until its turn ends', async () => {
    await play.getByRole('button', { name: 'Surprise…' }).click();
    const who = play.getByRole('region', { name: 'Who is surprised' });
    await who.getByRole('checkbox', { name: 'Brine Ghoul 1 is surprised' }).click();
    await who.getByRole('button', { name: 'Start Combat' }).click();
    const order = play.getByRole('region', { name: 'Turn order' });
    await order.waitFor();
    await waitFor(() => Boolean(scene()?.combat));
    await t.saved();
    const ghoul = tokenOf('Brine Ghoul 1');
    const entries = scene().combat.entries;
    assert.deepEqual(entries.filter((e: any) => e.surprised).map((e: any) => e.tokenId), [ghoul.id]);
    await chat.getByText('Surprised: Brine Ghoul 1 (Initiative with Disadvantage, rolled).', { exact: false }).waitFor();
    await order.getByRole('button', { name: 'Brine Ghoul 1 is no longer surprised' }).waitFor();
  });

  test('Persistent Rage as Initiative is rolled: Rage back, in the chat, and undone there (then done again by its button)', async () => {
    await waitFor(() => trait('Rage').uses.used === 0);
    assert.equal(trait('Rage').uses.used, 0, 'all five back: none were left');
    assert.deepEqual(trait('Persistent Rage').uses, { max: 1, used: 1, reset: 'long' }, 'once per long rest');
    const card = chat.locator('[data-card="feature"]').filter({ hasText: 'Persistent Rage' }).last();
    await card.getByText('Rage 0 → 5 of 5').waitFor();
    await card.getByRole('button', { name: 'Undo Persistent Rage' }).click();
    await waitFor(() => trait('Rage').uses.used === 5);
    assert.equal(trait('Rage').uses.used, 5);
    assert.equal(trait('Persistent Rage').uses, null, 'its use back as it was');
    await card.getByRole('button', { name: 'Use Persistent Rage' }).click();
    await waitFor(() => trait('Rage').uses.used === 0);
    assert.equal(trait('Rage').uses.used, 0);
  });

  test('Uncanny Metabolism as Initiative is rolled: Focus Points back and hit points healed, in the chat, undone there and done again', async () => {
    const hurt = Math.max(1, kael().hp.max - 12);
    await waitFor(() => trait('Monk’s Focus').uses.used === 0);
    assert.equal(trait('Monk’s Focus').uses.used, 0, 'none were left: done by itself');
    assert.equal(trait('Uncanny Metabolism').uses.used, 1, 'once per long rest');
    const healed = kael().hp.current - hurt;
    assert.ok(healed >= 3 && healed <= 8, `1d6 + 2 healed (${healed})`);
    const card = chat.locator('[data-card="feature"]').filter({ hasText: 'Uncanny Metabolism' }).last();
    await card.getByText(`Focus Points 0 → 2 of 2 · healed ${healed}`, { exact: false }).waitFor();
    await card.getByRole('button', { name: 'Undo Uncanny Metabolism' }).click();
    await waitFor(() => trait('Monk’s Focus').uses.used === 2);
    assert.equal(kael().hp.current, hurt, 'the healing taken off');
    assert.equal(trait('Uncanny Metabolism').uses.used, 0, 'its use back');
    await card.getByRole('button', { name: 'Use Uncanny Metabolism' }).click();
    await waitFor(() => trait('Monk’s Focus').uses.used === 0);
    assert.ok(kael().hp.current > hurt, 'healed again');
  });

  test('a raging barbarian’s attack: Rage’s damage added, Great Weapon Fighting done, Savage Attacker offered; Strength saves with Advantage', async () => {
    await play.getByRole('button', { name: 'Sheet', exact: true }).click();
    sheet = play.getByRole('complementary', { name: 'Sheet' });
    await sheet.getByRole('combobox', { name: 'Whose sheet' }).click();
    await play.getByRole('option', { name: 'Kael Thorn' }).click();
    await sheet.getByRole('tab', { name: 'actions' }).click();
    // Using Rage turns Raging on.
    await sheet.getByRole('button', { name: 'Use Rage', exact: true }).click();
    await waitFor(() => kael().raging === true);
    assert.equal(kael().raging, true);
    await sheet.getByRole('status').filter({ hasText: '+4 damage on attacks using Strength' }).waitFor();
    await sheet.getByRole('button', { name: 'Attack with Greataxe' }).click();
    const attack = chat.locator('[data-card="attack"]').filter({ hasText: 'Greataxe' }).last();
    await attack.getByText('+4 damage').waitFor();
    await attack.getByRole('button', { name: 'Undo Great Weapon Fighting' }).waitFor();
    await attack.getByRole('button', { name: 'Savage Attacker' }).click();
    await attack.getByText(/Savage Attacker/).first().waitFor();
    await t.saved();
    const card = cards(/^Greataxe$/).at(-1).card;
    // A critical doubles the dice (one roll in twenty): the modifiers stay as they are.
    assert.equal(card.rolls[1].expression, card.rolls[1].crit ? '2d12+8' : '1d12+8', 'Strength 18 (+4) and Rage +4');
    assert.match(card.rolls[1].label, /Great Weapon Fighting/);
    assert.ok(card.rolls[1].dice.groups[0].kept.every((v: number) => v >= 3), 'no 1 or 2 left');
    assert.equal(card.rolls.length, 3, 'to hit, damage, and Savage Attacker’s second roll');
    assert.equal(card.fighting.savageDone, true);
    await sheet.getByRole('tab', { name: 'checks' }).click();
    await sheet.getByRole('button', { name: 'Strength save' }).click();
    await t.saved();
    assert.match(cards(/^Strength Save$/).at(-1).card.rolls[0].expression, /^2d20kh1/);
  });

  test('Savage Attacker once a turn: used, the next attack’s button waits for the next turn', async () => {
    await sheet.getByRole('tab', { name: 'actions' }).click();
    await sheet.getByRole('button', { name: 'Attack with Greataxe' }).click();
    await waitFor(() => cards(/^Greataxe$/).length >= 2);
    const attack = chat.locator('[data-card="attack"]').filter({ hasText: 'Greataxe' }).last();
    const used = attack.getByRole('button', { name: 'Savage Attacker (Used This Turn)' });
    await used.waitFor();
    assert.equal(await used.isDisabled(), true, 'used this turn');
    assert.ok((tokenOf('Kael Thorn').effects ?? []).some((e: any) => e.name === 'Savage Attacker Used'), 'marked on his token till the turn ends');
    await play.getByRole('region', { name: 'Turn order' }).getByRole('button', { name: 'Next' }).click();
    const fresh = attack.getByRole('button', { name: 'Savage Attacker', exact: true });
    await fresh.waitFor();
    assert.equal(await fresh.isDisabled(), false, 'a new turn: there to use');
    await fresh.click();
    await attack.getByText(/Savage Attacker/).first().waitFor();
    await t.saved();
    assert.equal(cards(/^Greataxe$/).at(-1).card.fighting.savageDone, true);
  });

  test('Tabletop’s sheet in Play Mode attacks with the same rules: Rage’s damage and Great Weapon Fighting', async () => {
    await go(t.win, `/party/${kael().id}`);
    await t.win.getByRole('button', { name: 'Play Mode' }).click();
    await t.win.getByRole('status', { name: 'Play Mode' }).getByText(/go to/).waitFor();
    const before = cards(/^Greataxe$/).length;
    await t.win.getByRole('button', { name: 'Attack with Greataxe' }).click();
    await waitFor(() => cards(/^Greataxe$/).length > before);
    const attack = chat.locator('[data-card="attack"]').filter({ hasText: 'Greataxe' }).last();
    await attack.getByText('+4 damage').waitFor();
    await attack.getByRole('button', { name: 'Undo Great Weapon Fighting' }).waitFor();
    await t.saved();
    const card = cards(/^Greataxe$/).at(-1).card;
    // A critical doubles the dice (one roll in twenty): the modifiers stay as they are.
    assert.equal(card.rolls[1].expression, card.rolls[1].crit ? '2d12+8' : '1d12+8', 'Strength 18 (+4) and Rage +4, as Play’s Sheet');
    assert.match(card.rolls[1].label, /Great Weapon Fighting/);
    assert.equal(card.by.pcId, kael().id, 'whose it is: for what a hit does');
    // Play Mode off again: the sheet rolls in Tabletop.
    await t.win.getByRole('button', { name: 'Play Mode' }).click();
    await t.win.getByRole('status', { name: 'Play Mode' }).waitFor({ state: 'detached' });
  });

  test('with Apply Rules Automatically off: the same is said, done by hand', async () => {
    await play.getByRole('button', { name: 'Table Settings' }).click();
    const settings = play.getByRole('dialog', { name: /Table Settings/ });
    await settings.getByRole('switch', { name: 'Apply Rules Automatically' }).click();
    await t.saved();
    assert.equal(campaign().tabletop.table.applyRules, false);
    await play.keyboard.press('Escape');

    // The attack: Rage said, not added; Great Weapon Fighting a button, pressed by hand.
    await sheet.getByRole('tab', { name: 'actions' }).click();
    await sheet.getByRole('button', { name: 'Attack with Greataxe' }).click();
    const attack = chat.locator('[data-card="attack"]').filter({ hasText: 'Greataxe' }).last();
    await attack.getByText('+4 damage (not added: add it by hand)').waitFor();
    await t.saved();
    let card = cards(/^Greataxe$/).at(-1).card;
    // A critical (one roll in twenty) doubles the dice and says so.
    assert.equal(card.rolls[1].expression, card.rolls[1].crit ? '2d12+4' : '1d12+4');
    assert.equal(card.rolls[1].label, card.rolls[1].crit ? 'Critical Damage' : 'Damage');
    await attack.getByRole('button', { name: 'Great Weapon Fighting', exact: true }).click();
    await attack.getByRole('button', { name: 'Undo Great Weapon Fighting' }).waitFor();
    await t.saved();
    card = cards(/^Greataxe$/).at(-1).card;
    assert.equal(card.rolls[1].label, `${card.rolls[1].crit ? 'Critical Damage' : 'Damage'} · Great Weapon Fighting`);
    // The Strength save as picked (Advantage only if they pick it).
    await sheet.getByRole('tab', { name: 'checks' }).click();
    await sheet.getByRole('button', { name: 'Strength save' }).click();
    await t.saved();
    assert.match(cards(/^Strength Save$/).at(-1).card.rolls[0].expression, /^1d20/);
    // Raging ended by hand; the dice tray's /r for the damage they add themselves.
    await sheet.getByRole('switch', { name: 'Raging' }).click();
    await waitFor(() => kael().raging === false);
    assert.equal(kael().raging, false);
    await chat.getByRole('textbox', { name: 'Message' }).fill('/r 1d12+8 Greataxe, raging');
    await chat.getByRole('button', { name: 'Send' }).click();
    await waitFor(() => live<any>(vault().tableLog).some((e) => e.kind === 'roll' && e.roll.expression.includes('1d12+8')));

    // A long rest, Rage used: it doesn't start Raging by itself. Initiative rolled: Persistent Rage only offered, done by its button.
    await sheet.getByRole('tab', { name: 'actions' }).click();
    await sheet.getByRole('button', { name: 'Long Rest' }).click();
    await waitFor(() => trait('Rage').uses.used === 0 && trait('Persistent Rage').uses.used === 0);
    await sheet.getByRole('button', { name: 'Use Rage', exact: true }).click();
    await waitFor(() => trait('Rage').uses.used === 1);
    assert.equal(kael().raging, false, 'Raging is the player’s switch now');
    await sheet.getByRole('button', { name: 'Roll initiative' }).click();
    const init = chat.locator('[data-card="initiative"]').last();
    await init.getByText(/Rage 4 → 5 of 5 \(not done/).waitFor();
    assert.equal(trait('Rage').uses.used, 1, 'nothing changed by itself');
    await init.getByRole('button', { name: 'Use Persistent Rage' }).click();
    await waitFor(() => trait('Rage').uses.used === 0);
    assert.equal(trait('Rage').uses.used, 0);

    // Surprise marked by hand: said, not rolled with Disadvantage; the mark stays past its turn till the GM clears it.
    const order = play.getByRole('region', { name: 'Turn order' });
    await order.getByRole('button', { name: 'End combat' }).click();
    await waitFor(() => !scene().combat);
    await play.getByRole('button', { name: 'Surprise…' }).click();
    const who = play.getByRole('region', { name: 'Who is surprised' });
    await who.getByRole('checkbox', { name: 'Kael Thorn is surprised' }).click();
    await who.getByRole('button', { name: 'Start Combat' }).click();
    await chat.getByText('Surprised: Kael Thorn (Initiative with Disadvantage: roll again by hand).', { exact: false }).waitFor();
    await waitFor(() => Boolean(scene()?.combat));
    const count = scene().combat.entries.length;
    for (let i = 0; i < count; i++) await order.getByRole('button', { name: 'Next' }).click();
    await t.saved();
    assert.ok(scene().combat.entries.find((e: any) => e.tokenId === tokenOf('Kael Thorn').id).surprised, 'still marked: off, it’s the GM’s to clear');
    await order.getByRole('button', { name: 'Kael Thorn is no longer surprised' }).click();
    await waitFor(() => !scene().combat.entries.some((e: any) => e.surprised));
    assert.ok(!scene().combat.entries.some((e: any) => e.surprised));
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
