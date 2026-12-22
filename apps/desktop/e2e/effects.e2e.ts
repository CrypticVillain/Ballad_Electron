/**
 * Play → timed effects, pushes and damage defenses at a real table: the demo
 * game's road, played under the 2024 rules. Garrick's mastered longsword
 * hits a goblin: Sap goes on it by itself (Apply Rules Automatically) and
 * ends as Garrick's next turn starts, while the Prone the GM gave it by hand
 * (until removed) stays. Hilde's mastered warhammer pushes another goblin
 * into a wall: it stops before it, and Undo is there. A fire attack on Ilsa,
 * a tiefling, has Apply suggest Half, saying why. Then the same with the
 * rules not applied automatically: Sap only offered (put on by a click), due
 * at Garrick's turn but kept till the GM ends it, and Half picked by hand.
 * A token's effects show as a marker on the board (hover: each and when it
 * ends); one the GM hid, to the GM alone (Morgan, Ilsa's player, doesn't see it).
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Locator, Page } from 'playwright-core';
import { launch, newWindow, openWorldMenu, section, type Launched } from './app';
import { demoGame } from './demo-game';

/** The demo's squares, in map pixels. */
const SQUARE = 70;
const mid = (c: number) => (c + 0.5) * SQUARE;

describe('Timed effects, pushes and damage defenses', () => {
  let t: Launched;
  let play: Page;
  const game = demoGame(() => t);
  const { of, until, demo } = game;
  const road = () => of('playScenes').find((s) => s.name === 'The Goblin Road');
  const pc = (name: string) => of('pcs').find((p) => p.name === name);
  const tokenOf = (name: string) => of('tokens').find((x) => x.sceneId === road().id && x.refId === pc(name).id);
  /** The road's goblins, by the square they start on. */
  const goblinAt = (c: number, r: number) => of('tokens').find((x) => x.sceneId === road().id && x.kind === 'monster' && x.x === mid(c) && x.y === mid(r));
  let sapped: string;
  let pushed: string;
  const token = (id: string) => of('tokens').find((x) => x.id === id);
  const effects = (id: string) => (token(id).effects ?? []) as { name: string; due?: boolean }[];

  before(async () => {
    t = await launch();
    await section(t.win, 'Play');
    await game.setUp();
    // The table set up for it (as the GM would, by hand): the 2024 rules, Garrick's longsword (Sap) and Hilde's warhammer (Push)
    // mastered, Ilsa a tiefling, Garrick a fire attack; Garrick and Hilde beside a goblin each, a wall east of Hilde's;
    // the goblins easy to hit; a fight of Garrick, his goblin and Hilde, on Garrick's turn.
    const owner = game.registry().activeId;
    const world = demo();
    const scene = road();
    sapped = goblinAt(19, 2).id;
    pushed = goblinAt(20, 5).id;
    const changes = [
      { collection: 'worlds', id: world.id, record: { ...world, tabletop: { ...world.tabletop, ruleset: 'srd-5.2' } } },
      { collection: 'pcs', id: pc('Garrick Stone').id, record: { ...pc('Garrick Stone'), ruleset: 'srd-5.2', masteries: ['Longsword'], attacks: [...pc('Garrick Stone').attacks, { name: 'Fire Brand', bonus: 6, damage: '2d8+3 fire' }] } },
      { collection: 'pcs', id: pc('Hilde Ironbrew').id, record: { ...pc('Hilde Ironbrew'), ruleset: 'srd-5.2', masteries: ['Warhammer'] } },
      { collection: 'pcs', id: pc('Ilsa Marrow').id, record: { ...pc('Ilsa Marrow'), species: 'Tiefling', traits: [...pc('Ilsa Marrow').traits, { id: 'hellish', name: 'Hellish Resistance', source: 'Tiefling', text: 'You have resistance to fire damage.' }] } },
      { collection: 'tokens', id: tokenOf('Garrick Stone').id, record: { ...tokenOf('Garrick Stone'), x: mid(18), y: mid(2) } },
      { collection: 'tokens', id: tokenOf('Hilde Ironbrew').id, record: { ...tokenOf('Hilde Ironbrew'), x: mid(19), y: mid(5) } },
      { collection: 'tokens', id: sapped, record: { ...token(sapped), ac: 2 } },
      { collection: 'tokens', id: pushed, record: { ...token(pushed), ac: 2 } },
      {
        collection: 'playScenes',
        id: scene.id,
        record: {
          ...scene,
          walls: [{ id: 'east-wall', points: [{ x: 22 * SQUARE, y: 4 * SQUARE }, { x: 22 * SQUARE, y: 7 * SQUARE }] }],
          combat: { round: 1, turn: 0, entries: [{ tokenId: tokenOf('Garrick Stone').id, initiative: 30 }, { tokenId: sapped, initiative: 29 }, { tokenId: tokenOf('Hilde Ironbrew').id, initiative: 28 }] },
        },
      },
    ];
    await t.win.evaluate(({ owner, changes }) => (window as any).api.table.send(owner, changes), { owner, changes });
    await until('the table set up', () => demo().tabletop.ruleset === 'srd-5.2' && road().combat?.entries.length === 3 && pc('Ilsa Marrow').species === 'Tiefling');
    await t.saved();
    await t.win.getByRole('button', { name: 'Open Play: Demo: The Goblin Road' }).click();
    play = await newWindow(t);
    play.setDefaultTimeout(15_000);
    await play.getByRole('application').waitFor();
    await play.getByRole('button', { name: 'Sheet', exact: true }).click();
    await play.getByRole('button', { name: 'Chat', exact: true }).click();
  });
  after(() => t.close());

  const sheet = () => play.getByRole('complementary', { name: 'Sheet' });
  const chat = () => play.getByRole('complementary', { name: 'Chat' });
  const order = () => play.getByRole('region', { name: 'Turn order' });
  const whose = async (name: string) => {
    await sheet().getByRole('combobox', { name: 'Whose sheet' }).click();
    await play.getByRole('option', { name }).click();
  };
  /** Targets a token (right-click), and nothing else. */
  const target = async (id: string) => {
    const stop = play.getByRole('button', { name: 'Stop targeting' });
    if (await stop.count()) await stop.click();
    await play.locator(`[data-token="${id}"]`).dispatchEvent('contextmenu');
    await play.getByRole('status', { name: 'Targets' }).waitFor();
  };
  /** The GM's side panel (the picked token, or the scene's settings), shown or folded away. */
  const sidePanel = async (on: boolean) => {
    const button = play.getByRole('button', { name: 'Scene Settings' });
    if ((await button.getAttribute('aria-pressed')) !== String(on)) await button.click();
  };
  /** The chat, open. */
  const openChat = async () => {
    // (By the header's button: just after a dropdown, the page is hidden from the accessibility tree a moment.)
    const button = play.getByRole('button', { name: 'Chat', exact: true });
    if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
    await chat().waitFor();
  };
  const sent = (title: string) => of('tableLog').filter((e) => e.card?.title === title);
  /** Sends a sheet's attack: its card in the chat (the newest by that name). */
  const attack = async (weapon: string, title: string): Promise<Locator> => {
    await openChat();
    const before = sent(title).length;
    await sheet().getByRole('button', { name: `Attack with ${weapon}`, exact: true }).click();
    await until('the attack sent', () => sent(title).length > before);
    const card = chat().locator('[data-card="attack"]').filter({ hasText: title }).last();
    await card.waitFor();
    return card;
  };
  /** Attacks until it hits its target (a natural 1 misses whatever the AC): the card that hit. */
  const attackUntilHit = async (weapon: string, title: string): Promise<Locator> => {
    for (let i = 0; i < 6; i++) {
      const card = await attack(weapon, title);
      const hit = await card.locator('[data-hit]').first().getAttribute('data-hit');
      if (hit !== 'miss') return card;
    }
    assert.fail(`${weapon} never hit`);
  };
  const next = async () => {
    const before = road().combat.turn + road().combat.round * 10;
    await order().getByRole('button', { name: 'Next' }).click();
    await until('the next turn', () => road().combat.turn + road().combat.round * 10 !== before);
  };
  const pick = async (id: string) => {
    await sidePanel(true);
    // The whole map in view, beside the panels: the token's there to click.
    await play.getByRole('button', { name: 'Fit The Map' }).click();
    await play.locator(`[data-token="${id}"]`).click();
    await play.getByRole('complementary', { name: 'Picked token' }).waitFor();
  };

  test('Sap goes on by itself on a hit, and ends as Garrick’s next turn starts; the Prone put on by hand stays', async () => {
    await target(sapped);
    await whose('Garrick Stone');
    await sheet().getByRole('tab', { name: 'actions' }).click();
    const card = await attackUntilHit('Longsword', 'Longsword');
    await card.locator('[data-applied-effect="Sap"]').waitFor();
    await until('Sap on the goblin', () => effects(sapped).some((e) => e.name === 'Sap'));
    // Its marker on the board: one effect, and (hover) when it ends.
    const marker = play.locator(`[data-token="${sapped}"] [data-effects="1"]`);
    await marker.waitFor();
    assert.match((await marker.getAttribute('title')) ?? '', /^Sap: Ends once used or at the start of Garrick Stone’s next turn\.$/);
    // Prone, by hand: until removed.
    await pick(sapped);
    const panel = play.getByRole('complementary', { name: 'Picked token' });
    await panel.getByRole('button', { name: 'Prone', exact: true }).click();
    await until('Prone', () => token(sapped).conditions.includes('Prone'));
    await panel.locator('[data-effect="Sap"]').waitFor();
    // The goblin's turn, then Hilde's: Sap still counts.
    await next();
    await next();
    assert.ok(effects(sapped).some((e) => e.name === 'Sap'), 'still there before Garrick’s next turn');
    // Garrick's turn again (round 2): it ends; Prone doesn't.
    await next();
    await until('Sap ended', () => !effects(sapped).some((e) => e.name === 'Sap'));
    assert.equal(road().combat.round, 2);
    assert.ok(token(sapped).conditions.includes('Prone'), 'Prone stays till someone ends it');
    await panel.locator('[data-effect="Sap"]').waitFor({ state: 'detached' });
    await play.locator(`[data-token="${sapped}"] [data-effects]`).waitFor({ state: 'detached' });
    // The game log says so.
    await until('the log has it', () => of('gameLog').some((e) => /loses Sap/.test(e.text)));
  });

  test('Push: Hilde’s warhammer pushes a goblin 10 ft east; a wall stops it after 5, and Undo is there', async () => {
    await target(pushed);
    await whose('Hilde Ironbrew');
    const card = await attackUntilHit('Warhammer', 'Warhammer');
    await card.getByRole('button', { name: /^Push: push .+ 10 ft$/ }).click();
    await until('pushed to the wall', () => token(pushed).x === mid(21) && token(pushed).y === mid(5));
    await play.getByText('Stopped by a wall.').waitFor();
    // Undo, on its note: back where it was; then pushed again, to stay at the wall.
    await play.locator('[data-sonner-toast]').filter({ hasText: 'Stopped by a wall.' }).getByRole('button', { name: 'Undo' }).click();
    await until('back', () => token(pushed).x === mid(20));
    await card.getByRole('button', { name: /^Push: push .+ 10 ft$/ }).click();
    await until('at the wall again', () => token(pushed).x === mid(21));
  });

  test('fire on a tiefling: Apply suggests Half, and says why', async () => {
    const ilsa = tokenOf('Ilsa Marrow').id;
    await target(ilsa);
    await whose('Garrick Stone');
    const hp = pc('Ilsa Marrow').hp.current;
    const card = await attack('Fire Brand', 'Fire Brand');
    await card.getByRole('button', { name: /^Apply / }).first().click();
    const suggested = play.getByRole('menuitem').first();
    assert.equal(await suggested.getAttribute('data-suggested'), 'half');
    await suggested.getByText('Resistant to fire (Hellish Resistance)').waitFor();
    await suggested.click();
    const total = sent('Fire Brand').sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1).card.rolls.find((r: any) => r.type === 'fire').total;
    await until('half the fire', () => pc('Ilsa Marrow').hp.current === Math.max(0, hp - Math.floor(total / 2)));
  });

  test('rules not applied automatically: Sap offered, put on by a click, due at Garrick’s turn but kept, ended by hand; Half picked by hand', async () => {
    await play.getByRole('button', { name: 'Table Settings' }).click();
    const settings = play.getByRole('dialog', { name: /Table Settings/ });
    const auto = settings.getByRole('switch', { name: 'Apply Rules Automatically' });
    assert.equal(await auto.getAttribute('aria-checked'), 'true', 'on by default');
    await auto.click();
    await until('off', () => demo().tabletop.table?.applyRules === false);
    await play.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });

    await target(sapped);
    await whose('Garrick Stone');
    const card = await attackUntilHit('Longsword', 'Longsword');
    // Nothing goes on by itself: Sap is a button.
    await card.getByRole('button', { name: 'Put Sap on Goblin' }).waitFor();
    assert.ok(!effects(sapped).some((e) => e.name === 'Sap'));
    await card.getByRole('button', { name: 'Put Sap on Goblin' }).click();
    await until('Sap put on by hand', () => effects(sapped).some((e) => e.name === 'Sap'));
    // Round 2's goblin, Hilde, then Garrick (round 3): its ending has come, but it's only marked due.
    await next();
    await next();
    await next();
    assert.equal(road().combat.round, 3);
    await pick(sapped);
    const panel = play.getByRole('complementary', { name: 'Picked token' });
    await panel.locator('[data-effect="Sap"][data-due="true"]').waitFor();
    assert.ok(effects(sapped).some((e) => e.name === 'Sap'), 'kept till someone ends it');
    await panel.getByRole('button', { name: 'End Sap' }).click();
    await until('Sap ended by hand', () => !effects(sapped).some((e) => e.name === 'Sap'));
    assert.ok(token(sapped).conditions.includes('Prone'));

    // Fire on Ilsa, Half picked by hand (her defenses listed, not suggested: Table Settings → Automation is off).
    const ilsa = tokenOf('Ilsa Marrow').id;
    await target(ilsa);
    const hp = pc('Ilsa Marrow').hp.current;
    const fire = await attack('Fire Brand', 'Fire Brand');
    await fire.getByRole('button', { name: /^Apply / }).first().click();
    await play.getByLabel('Their defenses').getByText('Resistant to fire (Hellish Resistance)').waitFor();
    assert.equal(await play.getByRole('menuitem', { name: /^Suggested/ }).count(), 0, 'nothing picked for you');
    await play.getByRole('menuitem', { name: /^Half Damage/ }).click();
    const total = sent('Fire Brand').sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1).card.rolls.find((r: any) => r.type === 'fire').total;
    await until('half, by hand', () => pc('Ilsa Marrow').hp.current === Math.max(0, hp - Math.floor(total / 2)));
  });

  test('effect markers: the GM sees a hidden effect, Ilsa’s player only the one she may', async () => {
    const ilsa = tokenOf('Ilsa Marrow');
    // Put on by hand (the token panel's Effects): Bless, and Hexed hidden from the players.
    await pick(ilsa.id);
    const panel = play.getByRole('complementary', { name: 'Picked token' });
    const add = async (name: string, hidden = false) => {
      await panel.getByRole('button', { name: 'Add Effect' }).click();
      const form = play.getByRole('form', { name: 'Add an effect' });
      await form.getByRole('textbox', { name: 'Effect name' }).fill(name);
      if (hidden) await form.getByRole('checkbox', { name: 'Hidden from the players' }).click();
      await form.getByRole('button', { name: 'Add Effect' }).click();
      await until(`${name} on`, () => (token(ilsa.id).effects ?? []).some((e: any) => e.name === name));
    };
    await add('Bless');
    await add('Hexed', true);
    const gm = play.locator(`[data-token="${ilsa.id}"] [data-effects="2"]`);
    await gm.waitFor();
    const title = (await gm.getAttribute('title')) ?? '';
    assert.match(title, /^Bless: Ends /m);
    assert.match(title, /^Hexed \(hidden\): Ends /m);
    // Morgan, who plays Ilsa: her marker shows Bless alone.
    await play.close();
    await game.switchTo(/Morgan.*Plays Ilsa Marrow/);
    await openWorldMenu(t.win);
    await t.win.getByRole('group', { name: 'Section' }).getByRole('menuitem', { name: 'Play', exact: true }).hover();
    await t.win.locator('[data-slot="dropdown-menu-sub-content"]').getByRole('menuitem', { name: 'Play Demo: The Goblin Road' }).click();
    const theirs = await newWindow(t);
    theirs.setDefaultTimeout(15_000);
    await theirs.getByRole('application').waitFor();
    const marker = theirs.locator(`[data-token="${ilsa.id}"] [data-effects="1"]`);
    await marker.waitFor();
    assert.match((await marker.getAttribute('title')) ?? '', /^Bless: Ends [^\n]*$/);
    assert.doesNotMatch((await theirs.locator(`[data-token="${ilsa.id}"]`).getAttribute('aria-label')) ?? '', /Hexed/);
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
