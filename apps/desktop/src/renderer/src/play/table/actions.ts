import { natural, initiative, modifier, roll, signed, type Roll } from '@/lib/tabletop';
import { breakdown } from '@/components/tabletop/rolling';
import { usePreferences } from '@/stores/preferences';
import { useVault } from '@/stores/vault';
import type { TokenView } from '@/tabletop/battlemap/tokens/resolve';
import { updateRecord } from '@/lib/actions';
import { rulesetOf } from '@/lib/rulesets';
import { onInitiative } from '@/lib/rulesets/initiative';
import { stamp } from '../common';
import { pairDamage } from '../sheet/cards';
import { refillCard } from '../sheet/tableRules';
import { updatePlayScene } from '../scenes/actions';
import type { PlayerCharacter, World } from '@/lib/model';
import type { PlayScene } from '../scenes/model';
import { ordered, PING_MS, withoutTokens } from './logic';
import { initiativeDie, passTurn, surpriseAnnouncement } from './surprise';
import { aims } from './combat';
import { automates, rulesOf } from './rules';
import { currentTargets } from './targets';
import { combatBegan, turnChanged } from './effects';
import type { BoardTemplate, TableEntry, TurnOrder } from './model';

/**
 * Play → the table's actions: the log (say something, whisper, a roll, what
 * the table is told), pings, templates, and a scene's initiative.
 */

const store = () => useVault.getState();

/** Who's writing, at the table: their account and the name it goes by. */
export type Speaker = { worldId: string; accountId: string; who: string };

function log(speaker: Speaker, entry: Omit<TableEntry, keyof ReturnType<typeof stamp> | 'worldId' | 'accountId' | 'who'>): TableEntry {
  const made: TableEntry = { ...stamp(), ...speaker, ...entry };
  store().put('tableLog', made);
  return made;
}

/** Something said at the table, to everyone or (`to`) as a whisper. */
export const say = (speaker: Speaker, text: string, to?: string[]) => log(speaker, { kind: 'chat', text, ...(to ? { to } : {}) });

/** A roll, for the log (`to`: the GM's hidden roll, or a whispered one). */
export const logRoll = (speaker: Speaker, result: Roll, to?: string[]) =>
  log(speaker, {
    kind: 'roll',
    text: result.label ?? '',
    roll: { expression: result.expression, total: result.total, detail: breakdown(result), natural: natural(result), dice: { groups: result.groups, constant: result.constant }, look: usePreferences.getState().diceLook },
    ...(to ? { to } : {}),
  });

/** What `speaker` said or sent last (not a ping): within ten minutes. */
function lastBy(speaker: Speaker): TableEntry | undefined {
  const recent = Object.values(store().vault.tableLog).filter((e) => !e.deletedAt && e.kind !== 'ping' && e.accountId === speaker.accountId && e.who === speaker.who && Date.now() - Date.parse(e.createdAt) < 10 * 60_000);
  return recent.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

/**
 * A card from a sheet (rolled or just shown), to everyone or (`to`) as a
 * whisper. An attack's Dmg right after its Hit (the speaker's last card)
 * joins that card instead: one attack, a natural 20 doubling the damage
 * (unless Settings → Dice says not to link them).
 */
export function postCard(speaker: Speaker, card: TableEntry['card'], to?: string[]): TableEntry {
  const rules = rulesOf(speaker.worldId);
  // Table Settings: death saves to the GM only.
  if (card?.kind === 'death' && rules.secretDeathSaves) to = [];
  // Table Settings → Targets: what you're targeting goes with an attack, a spell or damage.
  if (card && rules.targeting && !card.targets && aims(card)) {
    const targets = currentTargets();
    if (targets.length) card = { ...card, targets };
  }
  if (card?.attack?.part === 'damage' && usePreferences.getState().linkHitDamage) {
    const last = lastBy(speaker);
    const paired = last?.kind === 'card' && JSON.stringify(last.to ?? null) === JSON.stringify(to ?? null) ? pairDamage(last.card, card) : null;
    if (last && paired) {
      store().patch('tableLog', last.id, { card: paired });
      return { ...last, card: paired };
    }
  }
  // Its dice show in the chat in the roller's look.
  const looked = card && card.rolls.length && !card.look ? { ...card, look: usePreferences.getState().diceLook } : card;
  return log(speaker, { kind: 'card', text: card?.title ?? '', card: looked, ...(to ? { to } : {}) });
}

/** "/em": something done, said as the speaker ("Brin draws his blade."). */
export const emote = (speaker: Speaker, text: string) => log(speaker, { kind: 'emote', text });

/** What the table is told (combat starts, a round begins). */
export const announce = (speaker: Speaker, text: string) => log(speaker, { kind: 'system', text });

/** A ping on the board: everyone sees it for a moment; then it goes (purged, not kept). */
export function ping(speaker: Speaker, sceneId: string, x: number, y: number) {
  const made = log(speaker, { kind: 'ping', text: '', ping: { sceneId, x, y } });
  setTimeout(() => store().purge('tableLog', made.id), PING_MS + 500);
}

// ── Templates ──

export function addTemplate(input: Omit<BoardTemplate, keyof ReturnType<typeof stamp>>): BoardTemplate {
  const made: BoardTemplate = { ...stamp(), ...input };
  store().put('templates', made);
  return made;
}

export const removeTemplates = (ids: string[]) => {
  for (const id of ids) store().remove('templates', id);
  return () => {
    for (const id of ids) store().restore('templates', id);
  };
};

// ── Initiative ──

/** A token's initiative bonus: a party member's sheet's, a creature's DEX, anyone else none. */
function bonusOf(view: TokenView): number {
  const v = store().vault;
  const ref = view.token.refId;
  if (view.token.kind === 'pc' && ref && v.pcs[ref]) return initiative(v.pcs[ref]!);
  if (view.token.kind === 'monster' && ref && v.monsters[ref]) return modifier(v.monsters[ref]!.abilities.dex);
  return 0;
}

/**
 * Rolls initiative for tokens: d20 + their bonus, each (a surprised one's
 * with Disadvantage under the 2024 rules, when the table applies them). A
 * party member's features that act as Initiative is rolled do (or are
 * offered), each in a card the table sees (lib/rulesets/initiative.ts).
 */
function rollFor(scene: PlayScene, views: TokenView[], speaker: Speaker | null, surprised: ReadonlySet<string> = new Set()): TurnOrder['entries'] {
  const v = store().vault;
  const rules = rulesetOf(v.worlds[scene.worldId] ?? null);
  const auto = automates(rulesOf(scene.worldId), 'autoSurprise');
  return views.map((view) => {
    const b = bonusOf(view);
    const s = surprised.has(view.token.id);
    const pc = view.token.kind === 'pc' && view.token.refId ? v.pcs[view.token.refId] : undefined;
    if (pc && speaker) initiativeRolled(pc, speaker);
    return { tokenId: view.token.id, initiative: roll(`${initiativeDie(rules, s, auto)}${b ? signed(b) : ''}`)?.total ?? 10, ...(s ? { surprised: true } : {}) };
  });
}

/**
 * Initiative rolled for a character (Start Combat, a token added to the fight;
 * their sheet's own roll puts it on its card): what their features give back,
 * done (Table Settings → Refills When Initiative Is Rolled) or offered, in a card
 * with Undo or the button to do it.
 */
export function initiativeRolled(pc: PlayerCharacter, speaker: Speaker) {
  const v = store().vault;
  const { refills, changes } = onInitiative(rulesetOf(pc, v.worlds), pc, automates(rulesOf(speaker.worldId), 'autoInitiativeRefills'));
  if (!refills.length) return;
  if (changes) updateRecord('pcs', pc.id, changes);
  postCard(speaker, refillCard(pc.name || 'Unnamed', pc.id, refills));
}

const said = (views: TokenView[], entries: TurnOrder['entries']) =>
  ordered({ round: 1, turn: 0, entries })
    .map((e) => `${views.find((v) => v.token.id === e.tokenId)?.name ?? 'Someone'} ${e.initiative ?? '–'}`)
    .join(' · ');

/**
 * Starts a fight on a scene: everyone in it rolls initiative (the hidden too,
 * for the GM), round 1. `surprised`: the tokens the GM marked surprised
 * (play/table/surprise.ts), named to the table.
 */
export function startCombat(scene: PlayScene, views: TokenView[], speaker: Speaker, surprised: string[] = []) {
  const marked = new Set(surprised);
  const entries = rollFor(scene, views, speaker, marked);
  const combat = { round: 1, turn: 0, entries };
  updatePlayScene(scene.id, { combat });
  // Effects begun before the fight whose ending names a turn: anchored to the turn order now.
  combatBegan(scene.id, combat, true);
  const shown = views.filter((v) => !v.token.hidden);
  const rules = rulesetOf(store().vault.worlds[scene.worldId] ?? null);
  const startled = surpriseAnnouncement(rules, shown.filter((v) => marked.has(v.token.id)).map((v) => v.name), automates(rulesOf(scene.worldId), 'autoSurprise'));
  announce(speaker, `Combat starts. ${said(shown, entries.filter((e) => shown.some((v) => v.token.id === e.tokenId)))}${startled ? ` ${startled}` : ''}`);
}

/** Adds tokens to the fight, rolling their initiative. */
export function joinCombat(scene: PlayScene, views: TokenView[], speaker?: Speaker) {
  const order = scene.combat;
  if (!order) return;
  const fresh = views.filter((v) => !order.entries.some((e) => e.tokenId === v.token.id));
  if (!fresh.length) return;
  const combat = { ...order, entries: [...order.entries, ...rollFor(scene, fresh, speaker ?? null)] };
  updatePlayScene(scene.id, { combat });
  combatBegan(scene.id, combat, false);
}

/** The GM marks a combatant surprised, or not (the turn order's mark). */
export const setSurprised = (scene: PlayScene, tokenId: string, surprised: boolean) =>
  scene.combat && setCombat(scene, { ...scene.combat, entries: scene.combat.entries.map((e) => (e.tokenId === tokenId ? (surprised ? { ...e, surprised: true } : { tokenId: e.tokenId, initiative: e.initiative }) : e)) });

export function setCombat(scene: PlayScene, combat: TurnOrder | null) {
  updatePlayScene(scene.id, { combat });
  // Timed effects whose turn came end with it (or, the fight over, those that end at a turn): play/table/effects.
  turnChanged(scene.id, combat);
}

/** A character's initiative, rolled: in a fight on the scene the table sees (their token in it), into the turn order. */
export function putInitiative(world: World, pcId: string, total: number) {
  const v = store().vault;
  const scene = v.playScenes[world.tabletop?.live?.sceneId ?? ''];
  const token = Object.values(v.tokens).find((t) => !t.deletedAt && t.sceneId === scene?.id && t.refId === pcId);
  if (!scene?.combat || !token) return;
  const has = scene.combat.entries.some((e) => e.tokenId === token.id);
  const combat = { ...scene.combat, entries: has ? scene.combat.entries.map((e) => (e.tokenId === token.id ? { ...e, initiative: total } : e)) : [...scene.combat.entries, { tokenId: token.id, initiative: total }] };
  setCombat(scene, combat);
  if (!has) combatBegan(scene.id, combat, false);
}

/** Whether a character's token in the fight on the scene the table sees is marked surprised. */
export function surprisedNow(world: World, pcId: string): boolean {
  const v = store().vault;
  const scene = v.playScenes[world.tabletop?.live?.sceneId ?? ''];
  const token = Object.values(v.tokens).find((t) => !t.deletedAt && t.sceneId === scene?.id && t.refId === pcId);
  return Boolean(token && scene?.combat?.entries.some((e) => e.tokenId === token.id && e.surprised));
}

export const leaveCombat = (scene: PlayScene, ids: string[]) => scene.combat && setCombat(scene, withoutTokens(scene.combat, ids));

/** A player ends their turn (their token's up): the next one's turn, and the table's told. */
export function endTurn(scene: PlayScene, name: string, speaker: Speaker) {
  if (!scene.combat) return;
  setCombat(scene, passTurn(scene.combat, automates(rulesOf(scene.worldId), 'autoSurprise')));
  announce(speaker, `${name} ends their turn.`);
}

export function endCombat(scene: PlayScene, speaker: Speaker) {
  setCombat(scene, null);
  announce(speaker, 'Combat ends.');
}
