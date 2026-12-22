import { toast } from 'sonner';
import { useEffect } from 'react';
import { newId, now, type World } from '@/lib/model';
import { activeEffects, adjustByEffects, anchorEffects, begin, effectConditions, hasEnded, turnBased, withEffect, type ActiveEffect, type EffectContext, type EffectTest, type Order } from '@/lib/rulesets/effects';
import { masteryOffer, type NewEffect, type Offer } from '@/lib/rulesets/offers';
import type { RollCard } from '../sheet/rolls';
import { attackRollOf, targetHit } from './combat';
import { ATTACK_ROLL } from '../../../../shared/table/hits';
import { useVault } from '@/stores/vault';
import type { Token } from '@/tabletop/battlemap/model';
import { canMove, type BoardAccess, type TokenView } from '@/tabletop/battlemap/tokens/resolve';
import { updateToken } from '@/tabletop/battlemap/tokens/actions';
import type { Speaker } from './actions';
import type { TableEntry } from './model';
import { pushPath, type PushResult } from './push';
import { automates, rulesOf, useTableRules, type TableRules } from './rules';
import { viewOf } from './targets';

/**
 * Play → timed effects at the table (the rules: lib/rulesets/effects.ts):
 * putting one on a token, editing, extending and ending it by hand (anyone
 * may, on the tokens they control and for effects they caused), a hit's
 * effects put on by themselves (Table Settings → Automation)
 * or offered, one-time effects used up by their roll, ended effects tidied
 * away at a turn change or when the fight ends, and a push. Every change is
 * a token's, so the game log records it and the GM can undo it; the table
 * checks a player's changes again (main/tableAccess.ts).
 */

const store = () => useVault.getState();

/** Who this window is at the table (Play's window sets it): whose effects it may change. Unset: the GM's (the main window). */
let here: BoardAccess | null = null;
export const setEffectsAccess = (access: BoardAccess | null) => {
  here = access;
};

/** What the table knows that effects end by, for a scene: its fight, and who's concentrating on what. */
export function contextOf(sceneId: string | undefined): EffectContext {
  const v = store().vault;
  const scene = sceneId ? v.playScenes[sceneId] : undefined;
  return {
    order: (scene?.combat ?? null) as Order | null,
    concentrating: (tokenId) => viewOf(tokenId)?.concentrating ?? null,
  };
}

const tokenOf = (id: string): Token | undefined => {
  const t = store().vault.tokens[id];
  return t && !t.deletedAt ? t : undefined;
};

/** A token's effects that still count (none for one that's gone). */
export function effectsOn(tokenId: string | null | undefined): ActiveEffect[] {
  const t = tokenId ? tokenOf(tokenId) : undefined;
  return t ? activeEffects(t.effects, contextOf(t.sceneId)) : [];
}

/**
 * Whether this viewer may change an effect (or put one on a token): the GM
 * any; a player one on a token they control, or one they caused; a one-time
 * effect used up by their roll (an attack against its bearer) too.
 */
export function mayChangeEffect(access: BoardAccess, view: TokenView, effect?: Pick<ActiveEffect, 'by' | 'once' | 'hidden'>, use = false): boolean {
  if (access.gm) return true;
  if (effect?.hidden) return false;
  if (canMove(access, view)) return true;
  if (!effect) return false;
  return effect.by === access.accountId || (use && Boolean(effect.once));
}

const mayHere = (view: TokenView, effect?: ActiveEffect, use = false) => !here || mayChangeEffect(here, view, effect, use);

/** A token's conditions as its effects leave them: what an effect brings, on while it counts (a party member's on their sheet). */
function syncConditions(token: Token, before: ActiveEffect[], after: ActiveEffect[]) {
  const had = effectConditions(before);
  const has = effectConditions(after);
  if (!had.length && !has.length) return;
  const v = store().vault;
  const pc = token.kind === 'pc' && token.refId ? v.pcs[token.refId] : undefined;
  const now = pc ? pc.conditions : token.conditions;
  const next = [...now.filter((c) => !had.includes(c) || has.includes(c)), ...has.filter((c) => !now.includes(c))];
  if (next.length === now.length && next.every((c) => now.includes(c))) return;
  if (pc) store().patch('pcs', pc.id, { conditions: next });
  else updateToken(token.id, { conditions: next });
}

/** Sets a token's effects, keeping the conditions they bring in step. */
function setEffects(token: Token, effects: ActiveEffect[]) {
  const before = activeEffects(token.effects, contextOf(token.sceneId));
  updateToken(token.id, { effects });
  syncConditions(token, before, activeEffects(effects, contextOf(token.sceneId)));
}

/** Who caused an effect: their token (and its name, as the table knows it). */
export type Causer = { tokenId: string | null; name?: string };

/** Puts an effect on a token, its ending worked out against the fight. Returns it (undefined: the token's gone, or it isn't this viewer's to change). */
export function addEffect(tokenId: string, effect: NewEffect, causer: Causer | null, speaker: Pick<Speaker, 'accountId'>): ActiveEffect | undefined {
  const token = tokenOf(tokenId);
  const view = viewOf(tokenId);
  if (!token || !view) return undefined;
  const made = begin(
    {
      ...effect,
      id: newId(),
      sourceTokenId: causer?.tokenId ?? null,
      sourceName: causer?.name ?? (causer?.tokenId ? viewOf(causer.tokenId)?.name : undefined),
      by: speaker.accountId,
      createdAt: now(),
    },
    tokenId,
    contextOf(token.sceneId),
  );
  if (!mayHere(view, made)) return undefined;
  setEffects(token, withEffect(token.effects, made));
  return made;
}

/** Ends effects on a token, by id. */
export function endEffects(tokenId: string, ids: string[], use = false) {
  const token = tokenOf(tokenId);
  const view = viewOf(tokenId);
  if (!token || !view || !ids.length) return;
  const gone = (token.effects ?? []).filter((e) => ids.includes(e.id) && mayHere(view, e, use)).map((e) => e.id);
  if (gone.length) setEffects(token, (token.effects ?? []).filter((e) => !gone.includes(e.id)));
}

export const endEffect = (tokenId: string, id: string) => endEffects(tokenId, [id]);

/** Changes an effect by hand: its words, what it does, its ending (worked out again against the fight), whether the players see it. */
export function editEffect(tokenId: string, id: string, changes: Partial<NewEffect> & { sourceTokenId?: string | null }) {
  const token = tokenOf(tokenId);
  const view = viewOf(tokenId);
  const was = token?.effects?.find((e) => e.id === id);
  if (!token || !view || !was || !mayHere(view, was)) return;
  const sourceName = changes.sourceTokenId !== undefined ? (changes.sourceTokenId ? viewOf(changes.sourceTokenId)?.name : undefined) : was.sourceName;
  const merged: ActiveEffect = { ...was, ...changes, sourceName, due: false };
  const timing = changes.end !== undefined || changes.rounds !== undefined || changes.sourceTokenId !== undefined;
  const next = timing ? begin({ ...merged, at: undefined } as ActiveEffect, tokenId, contextOf(token.sceneId)) : merged;
  setEffects(token, (token.effects ?? []).map((e) => (e.id === id ? next : e)));
}

/** One-time effects a roll used (Sap's Disadvantage, Vex's Advantage), ended: on the roller's token, and on its targets for attacks against them. */
export function spendEffects(used: string[], tokenIds: (string | null | undefined)[]) {
  if (!used.length) return;
  for (const id of new Set(tokenIds.filter((x): x is string => Boolean(x)))) {
    const mine = (tokenOf(id)?.effects ?? []).filter((e) => used.includes(e.id)).map((e) => e.id);
    if (mine.length) endEffects(id, mine, true);
  }
}

/**
 * Which ended effects the table takes away by itself: all of them (Table
 * Settings → Timed Effects End On Their Turn), or only Savage Attacker's
 * once-a-turn mark (Limit Once-Per-Turn Features); null: none, each stays
 * with End.
 */
export function endsByItself(rules: TableRules): ((e: ActiveEffect) => boolean) | null {
  if (automates(rules, 'autoEffectsEnd')) return () => true;
  if (automates(rules, 'autoOncePerTurn')) return (e) => e.name === SAVAGE_USED;
  return null;
}

/**
 * A scene's ended effects tidied away (Table Settings → Timed Effects End On
 * Their Turn): only those that ended, whose turn came, whose causer stopped
 * concentrating, or (the fight's over) any that ended at a turn; every other
 * effect stays. Only what this window may change; the rest stay till the
 * GM's does.
 */
export function tidyEffects(sceneId: string) {
  const scene = store().vault.playScenes[sceneId];
  const ends = scene ? endsByItself(rulesOf(scene.worldId)) : null;
  if (!scene || !ends) return;
  const ctx = contextOf(sceneId);
  for (const t of Object.values(store().vault.tokens)) {
    if (t.deletedAt || t.sceneId !== sceneId || !t.effects?.length) continue;
    const view = viewOf(t.id);
    if (!view) continue;
    const ended = t.effects.filter((e) => ends(e) && hasEnded(e, ctx) && mayHere(view, e)).map((e) => e.id);
    if (ended.length) setEffects(t, t.effects.filter((e) => !ended.includes(e.id)));
  }
}

/**
 * The fight on a scene ended: effects that end at a turn won't see it come.
 * Applying rules automatically, they end; otherwise they're marked due, for
 * the table to end.
 */
export function fightEnded(sceneId: string) {
  const scene = store().vault.playScenes[sceneId];
  if (!scene) return;
  const ends = endsByItself(rulesOf(scene.worldId));
  for (const t of Object.values(store().vault.tokens)) {
    if (t.deletedAt || t.sceneId !== sceneId || !t.effects?.some((e) => turnBased(e.end) && e.at)) continue;
    const view = viewOf(t.id);
    if (!view) continue;
    const next = t.effects.flatMap((e) => (turnBased(e.end) && e.at && mayHere(view, e) ? (ends?.(e) ? [] : [{ ...e, due: true }]) : [e]));
    setEffects(t, next);
  }
}

/**
 * A fight began on a scene (Start Combat), or tokens joined it: effects begun
 * outside a fight whose ending names a turn get their point in the turn order
 * now, if whoever's turn they wait for is in it (lib/rulesets/effects
 * anchorEffects). Applying rules automatically only: otherwise each still
 * says to end it by hand (or its ending can be set again, in its edit).
 */
export function combatBegan(sceneId: string, order: Order, starting: boolean) {
  const scene = store().vault.playScenes[sceneId];
  if (!scene || !automates(rulesOf(scene.worldId), 'autoEffectsEnd')) return;
  for (const t of Object.values(store().vault.tokens)) {
    if (t.deletedAt || t.sceneId !== sceneId || !t.effects?.length) continue;
    const view = viewOf(t.id);
    if (!view) continue;
    const next = anchorEffects(t.effects, t.id, order, starting);
    if (next === t.effects) continue;
    const mine = next.map((e, i) => (mayHere(view, t.effects![i]) ? e : t.effects![i]!));
    if (mine.some((e, i) => e !== t.effects![i])) setEffects(t, mine);
  }
}

/** After the turn order changed (play/table/actions setCombat): ended effects tidied, or the fight's end seen to. */
export function turnChanged(sceneId: string, combat: Order | null) {
  if (combat) tidyEffects(sceneId);
  else fightEnded(sceneId);
}

/**
 * The GM's window keeps a scene's effects tidy as the table plays (the turn
 * changed in a player's window, a caster stopped concentrating), when rules
 * apply automatically, not while the board's frozen; and tells the module
 * who this window is.
 */
export function useEffectsKeeper(world: World, sceneId: string | undefined, access: BoardAccess) {
  const scene = useVault((s) => (sceneId ? s.vault.playScenes[sceneId] : undefined));
  const tokens = useVault((s) => s.vault.tokens);
  const pcs = useVault((s) => s.vault.pcs);
  const table = useTableRules(world.id);
  const auto = Boolean(endsByItself(table));
  const frozen = Boolean(world.tabletop?.frozen);
  useEffect(() => {
    setEffectsAccess(access);
  }, [access]);
  useEffect(() => {
    if (!access.gm || !auto || frozen || !sceneId) return;
    const timer = setTimeout(() => tidyEffects(sceneId), 400);
    return () => clearTimeout(timer);
  }, [access.gm, auto, frozen, sceneId, scene?.combat, tokens, pcs]);
}

// ── On the board ──

/** The effects a token's marker shows this viewer: lib/rulesets/effects effectBadges. */
export { effectBadges, type EffectBadge } from '@/lib/rulesets/effects';

// ── Once a turn ──

/** The mark Savage Attacker leaves on whoever used it, in a fight: it ends with the turn (once a turn, any turn: an opportunity attack's too). */
export const SAVAGE_USED = 'Savage Attacker Used';

/** Whether a token used Savage Attacker this turn (in a fight; outside one there are no turns to count). */
export const savageUsed = (tokenId: string | null | undefined) => effectsOn(tokenId).some((e) => e.name === SAVAGE_USED);

/**
 * Savage Attacker used by a token's character: in a fight, marked on it till
 * the turn ends (so the card's button waits for the next turn). Outside a
 * fight, nothing: it's always there to use.
 */
export function markSavage(tokenId: string | null | undefined, speaker: Pick<Speaker, 'accountId'>): ActiveEffect | undefined {
  const token = tokenId ? tokenOf(tokenId) : undefined;
  if (!token || !contextOf(token.sceneId).order?.entries.some((e) => e.tokenId === token.id)) return undefined;
  return addEffect(token.id, { name: SAVAGE_USED, text: 'Savage Attacker is used for this turn.', mods: [{ kind: 'note', text: 'Savage Attacker used this turn' }], end: 'turnEnd', replaces: true }, { tokenId: token.id }, speaker);
}

// ── A hit's effects ──

/** An effect an offer puts on a target, caused by the card's roller. */
export function applyOffer(offer: Offer, targetId: string, causer: Causer | null, speaker: Pick<Speaker, 'accountId'>): ActiveEffect[] {
  return offer.effects.map((e) => addEffect(targetId, e, causer, speaker)).filter((e): e is ActiveEffect => Boolean(e));
}

/** What a card put on a target (kept on the card: shown, with End). */
export type CardEffect = { tokenId: string; effectId: string; name: string };

/** Records on a chat card what it put on its targets. */
export function noteOnCard(entry: TableEntry, added: CardEffect[]) {
  if (!added.length) return;
  const now_ = store().vault.tableLog[entry.id]?.card;
  if (!now_) return;
  store().patch('tableLog', entry.id, { card: { ...now_, effects: [...(now_.effects ?? []), ...added] } });
}

// ── Pushing ──

/** The table's walls and tokens on a token's scene, for a push. */
function pushOn(token: Token) {
  const v = store().vault;
  const scene = v.playScenes[token.sceneId];
  const others = Object.values(v.tokens).filter((t) => !t.deletedAt && t.sceneId === token.sceneId && t.id !== token.id);
  return { scene, others };
}

/** Where a push would leave a token (nothing moved). */
export function pushPreview(targetId: string, fromTokenId: string, feet: number): PushResult | null {
  const target = tokenOf(targetId);
  const from = tokenOf(fromTokenId);
  if (!target || !from) return null;
  const { scene, others } = pushOn(target);
  if (!scene) return null;
  return pushPath(target, from, feet, scene.grid, scene.walls ?? [], others);
}

/**
 * Pushes a token straight away from another, stopping before walls, closed
 * doors and other tokens; says how far it went, with an Undo.
 */
export function pushToken(targetId: string, fromTokenId: string, feet: number, label: string): PushResult | null {
  const target = tokenOf(targetId);
  const result = pushPreview(targetId, fromTokenId, feet);
  if (!target || !result) return null;
  const view = viewOf(targetId);
  const name = view?.name ?? 'It';
  if (!result.moved) {
    toast(`${name} Isn’t Moved`, { description: result.stopped === 'wall' ? 'A wall is in the way.' : result.stopped === 'token' ? 'Another token is in the way.' : 'Nothing to push it away from.' });
    return result;
  }
  const back = { x: target.x, y: target.y };
  updateToken(targetId, { x: result.x, y: result.y });
  toast(`${label}: ${name} Pushed ${result.moved} ft`, {
    description: result.stopped ? `Stopped by ${result.stopped === 'wall' ? 'a wall' : 'another token'}.` : undefined,
    action: { label: 'Undo', onClick: () => tokenOf(targetId) && updateToken(targetId, back) },
  });
  return result;
}

// ── Rolls ──

/** The token a sheet rolls for, on the scene the table sees: a party member's; a creature's picked one, else its first. */
export function rollerToken(worldId: string, ref: { pcId?: string | null; monsterId?: string | null }, picked: string[] = []): string | null {
  const v = store().vault;
  const sceneId = v.worlds[worldId]?.tabletop?.live?.sceneId;
  if (!sceneId) return null;
  const on = Object.values(v.tokens).filter((t) => !t.deletedAt && t.sceneId === sceneId && t.refId && t.refId === (ref.pcId ?? ref.monsterId));
  return (on.find((t) => picked.includes(t.id)) ?? on[0])?.id ?? null;
}

/** What effects a roller's d20 tests get (lib/rulesets/conditions Afflicted's effect fields). */
export type RollEffects = { effects: ActiveEffect[]; against: ActiveEffect[]; attacker: string | null; remind: boolean; conditionsSaid: boolean };

/** A roller's effects and their targets' (for attacks against them), as the table has them now; said only, as Table Settings → Automation says (effects; conditions and exhaustion). */
export function rollEffects(worldId: string, tokenId: string | null, targetIds: string[]): RollEffects {
  return { effects: effectsOn(tokenId), against: targetIds.flatMap((id) => effectsOn(id)), attacker: tokenId, remind: !automates(rulesOf(worldId), 'autoEffectRolls'), conditionsSaid: !automates(rulesOf(worldId), 'autoConditions') };
}

/** The d20 test a card's roll was (its first: an attack, a save, a check), for the effects it uses up. */
export function testOf(card: RollCard): EffectTest | null {
  if (attackRollOf(card)) return 'attack';
  if (card.kind === 'save') return 'save';
  if (card.kind === 'check' || card.kind === 'skill' || card.kind === 'initiative') return 'check';
  return null;
}

/** A card's targets it hit (or might have: no AC to tell): any of its attack rolls (Eldritch Blast's beams) against each one's AC. */
export function hitTargets(card: RollCard): { tokenId: string; known: boolean }[] {
  const attacks = card.rolls.filter((r) => ATTACK_ROLL.test(r.label));
  if (!attacks.length) return [];
  return (card.targets ?? []).flatMap((t): { tokenId: string; known: boolean }[] => {
    // (Online, a player's card carries what the GM's computer worked out: they never have a creature's AC.)
    const results = attacks.map((a, i) => targetHit(a, t, i));
    if (results.some((r) => r === 'hit' || r === 'crit')) return [{ tokenId: t.tokenId, known: true }];
    return results.includes(null) ? [{ tokenId: t.tokenId, known: false }] : [];
  });
}

/**
 * After a sheet's card is sent: the one-time effects its roll used are ended
 * (Table Settings → One-Time Effects Used Up By Their Roll), and a mastered
 * weapon's Sap, Slow or Vex goes on each target it surely hit (Weapon
 * Mastery On A Hit; kept on the card, with End). Off, each stays: End, or
 * the card's button.
 */
export function afterRoll(entry: TableEntry, speaker: Speaker, roller: string | null) {
  const card = entry.card;
  // A Dmg joined to its Hit: the Hit's roll did all this when it was sent.
  if (!card || card.attack?.part === 'both') return;
  const rules = rulesOf(speaker.worldId);
  const targets = (card.targets ?? []).map((t) => t.tokenId);
  const test = testOf(card);
  // Only what the roll could have used: effects that changed it (not when they're only said).
  if (test && automates(rules, 'autoEffectsUsedUp') && automates(rules, 'autoEffectRolls')) spendEffects(adjustByEffects(test, undefined, effectsOn(roller), test === 'attack' ? targets.flatMap((id) => effectsOn(id)) : [], roller).used, [roller, ...targets]);
  const offer = masteryOffer(card.mastery?.property);
  if (!offer?.automatic || !automates(rules, 'autoMastery')) return;
  const causer: Causer = { tokenId: roller };
  const added: CardEffect[] = [];
  for (const hit of hitTargets(card).filter((h) => h.known))
    for (const e of applyOffer(offer, hit.tokenId, causer, speaker)) added.push({ tokenId: hit.tokenId, effectId: e.id, name: e.name });
  noteOnCard(entry, added);
}
