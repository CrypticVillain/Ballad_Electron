import { mergeFeatures, type CharacterClass, type Trait } from '@/lib/compendium/classes';
import { classesOf, isMulticlass, withClasses } from '@/lib/multiclass';
import { newId, type Ability, type ClassEntry, type Feature, type ItemInfo, type PlayerCharacter } from '@/lib/model';
import { actionKind, averageLevelHp, improve, modifier, usesFromText } from '@/lib/tabletop';
import { applyOrder, expertiseAt, languagesAt, masteryOptions, ordersOf, withExpertise, withLanguages, withMasteries, type OrderId } from './building';
import { masteryCount } from './mastery';
import { addFavored, favoredAt, type FavoredKind } from './ranger';
import { featureHp, sheetArmorClass, withFeatureIncreases } from './sheet';
import { featAllowed, featById, FEATS_2024, originLevelUp, takeFeat, type Feat2024, type FeatChoices } from './srd52/origins';
import type { Ruleset } from './types';
import { arcanumGained, arcanumLevel, invocationFeature, invocationsKnown, PACT_BOON_SOURCE, pactBoonFeature } from './warlock';

/**
 * levelUp.ts — a level gained, by a character's ruleset (pure; tests in
 * levelUp.test.ts): what Level Up (screens/tabletop/LevelUp.tsx) shows and
 * the sheet it makes. The class the level goes in (one they have, a new one,
 * or one of their own), its hit points (the die rolled or the average, plus
 * Constitution, and what features add: Dwarven Toughness, Draconic
 * Resilience), a subclass, the class's features (counted ones brought up),
 * an ability score improvement or a feat (2024: taken with what it does,
 * takeFeat; an Epic Boon at 19, up to 30), a Fighting Style feat for a 2024
 * Fighting Style feature, a warlock's choices, spells and slots; and under
 * the 2024 rules what the character's species brings at the level
 * (originLevelUp: later traits, lineage spells, Alert growing). Scores a
 * feature takes past 20 (Primal Champion) stay, and Armor Class follows the
 * scores and features (Unarmored Defense): by the change they make, so an
 * Armor Class set by hand keeps its difference. The class's picks
 * (building.ts): Expertise, languages (2024 Deft Explorer, 2014 Favored
 * Enemy), a 2014 ranger's favored enemies and terrains (ranger.ts), new
 * weapons to master when the count rises, a 2024 Divine or Primal Order;
 * each can be left for the sheet. The level's new spells
 * (newSpellCounts) are counted the same way here and in the creator.
 */

/** Ability score improvement levels for a class of the table's own. */
export const ASI_LEVELS = [4, 8, 12, 16, 19];

/** Where the level goes: a class they have, a ruleset's class they take up, or another class they name. */
export type LevelTarget = { kind: 'advance'; index: number } | { kind: 'join'; id: string } | { kind: 'other'; name?: string };

/** A feat picked: one of the ruleset's (`id`, taken with its choices) or one named by hand. */
export type FeatPick = { id?: string | null; name: string; text: string; choices?: FeatChoices };

/** What the player picked in Level Up (anything left out takes its default: the average, the SRD's subclass, every feature). */
export type LevelChoices = {
  hitDie?: number;
  /** The hit die rolled (with the Constitution modifier as it was), or the average if unset. */
  hp?: number;
  subclass?: { srd: boolean; name: string };
  /** Features not to add. */
  skip?: string[];
  /** A feature of a class of their own. */
  custom?: Trait;
  asi?: { mode: 'two' | 'one' | 'feat'; picks?: Ability[]; feat?: FeatPick };
  /** 2024: the Fighting Style feats for the Fighting Style features gained. */
  styles?: FeatPick[];
  spells?: { name: string; level: number }[];
  invocations?: { name: string; choice?: string }[];
  replacing?: string | null;
  boon?: string | null;
  tome?: { name: string; level: number }[];
  arcanumSpell?: string | null;
  skill?: string | null;
  instrument?: string;
  /** Expertise picked (skills, or "Thieves' Tools" where allowed), for the level's Expertise feature. */
  expertise?: string[];
  /** Languages learned, for the level's languages (2024 Deft Explorer, 2014 Favored Enemy). */
  languages?: string[];
  /** 2024: weapons to master, for the Weapon Mastery count's rise. */
  masteries?: string[];
  /** 2024: a Divine or Primal Order, for the feature gained. */
  order?: OrderId | null;
  /** 2014 ranger: favored enemies and terrains added at the level (ranger.ts), for Favored Enemy and Natural Explorer. */
  favored?: Partial<Record<FavoredKind, string[]>>;
};

/**
 * The spells a level brings to pick: new cantrips, and new spells known (or
 * prepared, or for a wizard's spellbook) up to the highest level the class's
 * table gives at its new level. `scores`: after the level's improvement (a
 * 2014 cleric prepares more with more Wisdom).
 */
export function newSpellCounts(rules: Ruleset, cls: CharacterClass | undefined, fromLevel: number, toLevel: number, before: PlayerCharacter['abilities'], after: PlayerCharacter['abilities']) {
  const was = rules.spellCounts(cls, fromLevel, before);
  const now = rules.spellCounts(cls, toLevel, after);
  return { cantrips: Math.max(0, now.cantrips - was.cantrips), spells: Math.max(0, now.spells - was.spells), maxLevel: now.maxLevel, prepared: now.prepared, total: now };
}

/** Everything that follows from where the level goes (and whether the subclass taken is the SRD's). */
export function levelPlan(rules: Ruleset, pc: PlayerCharacter, target: LevelTarget, subclassSrd = true) {
  const classes = classesOf(pc);
  const multi = isMulticlass(pc);
  const joining = target.kind !== 'advance';
  const joined = target.kind === 'join' ? rules.classes.find((c) => c.id === target.id) : undefined;
  const entry: ClassEntry =
    target.kind === 'advance' ? classes[target.index]! : joined ? { className: joined.name, classId: joined.id, subclass: '', level: 0, hitDie: joined.hitDie } : { className: (target.kind === 'other' ? (target.name ?? '') : '').trim(), subclass: '', level: 0 };
  // A class named by hand is the table's own, even if it shares a name with one of the ruleset's.
  const cls: CharacterClass | undefined = target.kind === 'other' ? undefined : (joined ?? rules.classOf(entry));
  const level = Math.min(20, pc.level + 1);
  const classLevel = entry.level + 1;
  const row = cls?.levels[classLevel - 1];
  const getsSubclass = Boolean(cls?.subclass && classLevel === cls.subclass.level && !entry.subclass);
  const hasSubclass = Boolean(cls?.subclass && classLevel >= cls.subclass.level && (entry.subclassId === cls.subclass.id || (getsSubclass && subclassSrd) || entry.subclass === cls.subclass.name));
  // What another of their classes gave already (Extra Attack, Unarmored Defense) isn't gained twice.
  const others = classes.filter((_, i) => !(target.kind === 'advance' && i === target.index));
  const settled = rules.multiclass.settleFeatures(pc.traits ?? [], cls ? rules.featuresAt(cls, classLevel, hasSubclass) : [], others);
  // 2024: level 19 is an Epic Boon, a feat (no scores in its place).
  const epic = Boolean((row?.extra as { epic_boon?: number } | undefined)?.epic_boon) && !row?.asi;
  const asi = cls ? Boolean(row?.asi) || epic : ASI_LEVELS.includes(classLevel);
  const warlock = cls?.id === 'warlock';
  // 2024: a Fighting Style feature is a Fighting Style feat to pick.
  const styles = rules.feats.some((f) => f.category === 'Fighting Style') ? settled.gained.filter((g) => /^(Additional )?Fighting Style$/.test(g.trait.name)).length : 0;
  // The class's picks: Expertise, more weapons to master, an order.
  const next = target.kind === 'advance' ? classes.map((c, i) => (i === target.index ? { ...c, level: classLevel } : c)) : [...classes, { ...entry, level: 1 }];
  const masteries = { before: masteryCount(rules, pc), after: masteryCount(rules, withClasses(next)) };
  const orders = settled.gained.flatMap((g) => ordersOf(g.trait.name));
  return {
    classes,
    multi,
    joining,
    joined,
    entry,
    cls,
    level,
    classLevel,
    row,
    getsSubclass,
    hasSubclass,
    others,
    settled,
    epic,
    asi,
    warlock,
    styles,
    single: !multi && !joining,
    arcanum: warlock ? arcanumGained(classLevel) : null,
    invocationsKnown: warlock ? invocationsKnown(rules, classLevel) : 0,
    getsBoon: warlock && classLevel === 3 && rules.pactBoons.length > 0 && !(pc.traits ?? []).some((f) => f.source === PACT_BOON_SOURCE),
    expertise: expertiseAt(rules, cls, classLevel),
    languages: languagesAt(rules, cls, classLevel),
    favored: favoredAt(rules, cls, classLevel),
    masteries,
    newMasteries: masteries.after > masteries.before ? Math.max(0, masteries.after - (pc.masteries ?? []).length) : 0,
    orders,
  };
}

/** The scores after an ability score improvement (+1 to two, or +2 to one; none past 20). */
export function improvedScores(pc: Pick<PlayerCharacter, 'abilities'>, mode: 'two' | 'one' | 'feat', picks: Ability[]) {
  return mode === 'feat' ? pc.abilities : improve(pc.abilities, mode === 'one' ? picks.slice(0, 1).flatMap((a) => [a, a]) : picks.slice(0, 2));
}

/**
 * The feats a character can take at the level they're reaching: those whose
 * prerequisites they meet (2024's Ability Score Improvement is the scores
 * step itself, so it's not among them), an Epic Boon's first.
 */
export function featsOffered(rules: Ruleset, pc: PlayerCharacter, level: number, epic: boolean): Feat2024[] {
  const at = { ...pc, level };
  const list = (rules.feats as Feat2024[]).filter((f) => f.id !== 'ability-score-improvement' && f.category !== 'Fighting Style' && (!FEATS_2024.includes(f) || featAllowed(at, f)));
  return epic ? [...list.filter((f) => f.category === 'Epic Boon'), ...list.filter((f) => f.category !== 'Epic Boon')] : list.filter((f) => f.category !== 'Epic Boon');
}

/** The Fighting Style feats a character can take (not one they have). */
export const stylesOffered = (rules: Ruleset, pc: PlayerCharacter) => (rules.feats as Feat2024[]).filter((f) => f.category === 'Fighting Style' && !(pc.traits ?? []).some((t) => t.source === 'Feat' && t.name === f.name));

/** A ruleset's feat a pick means (by id, else by name), if it's one whose effects are known. */
const rulesFeat = (rules: Ruleset, pick: FeatPick | undefined): Feat2024 | undefined => {
  if (!pick?.name.trim() && !pick?.id) return undefined;
  const feat = featById(pick.id) ?? FEATS_2024.find((f) => f.name.toLowerCase() === pick.name.trim().toLowerCase());
  return feat && rules.feats.includes(feat) ? feat : undefined;
};

/** A feat named by hand, as a plain feature. */
const plainFeat = (pick: FeatPick): Feature => ({ id: newId(), name: pick.name.trim(), source: 'Feat', text: pick.text, uses: usesFromText(pick.text), action: actionKind(pick.text) });

/**
 * The sheet after a level, and the hit points and features it gained.
 * `item` finds an item by name (for Armor Class and the Defense and Archery
 * feats; without it Armor Class is left alone); `spellLevel` a spell's level.
 */
export function levelUp(
  rules: Ruleset,
  pc: PlayerCharacter,
  target: LevelTarget,
  choices: LevelChoices = {},
  helpers: { item?: (name: string) => ItemInfo | undefined; spellLevel?: (name: string) => number } = {},
): { changes: Partial<PlayerCharacter>; hpGain: number; added: Feature[] } {
  const subclass = choices.subclass;
  const plan = levelPlan(rules, pc, target, subclass?.srd ?? true);
  const { cls, entry, classLevel, level, settled, single, multi, joining, joined, classes } = plan;
  const hitDie = choices.hitDie ?? entry.hitDie ?? cls?.hitDie ?? 8;
  const rolled = Math.max(1, choices.hp ?? averageLevelHp(hitDie, pc.abilities.con));
  const mode = plan.epic ? 'feat' : (choices.asi?.mode ?? 'two');
  const sub = subclass ?? { srd: Boolean(cls?.subclass), name: cls?.subclass?.name ?? '' };
  const skip = choices.skip ?? [];
  const boonPick = plan.getsBoon ? rules.pactBoons.find((b) => b.name === choices.boon) : undefined;
  // The 2014 Pact Boon's own feature gives way to the boon picked.
  const kept = settled.gained.filter((g) => !skip.includes(g.trait.name) && !(boonPick && g.trait.name === 'Pact Boon'));
  // Scores: the improvement's, then what a feature gained raises past 20 (Primal Champion, Body and Mind).
  const scores = withFeatureIncreases(plan.asi ? improvedScores(pc, mode, choices.asi?.picks ?? []) : pc.abilities, kept.map((g) => g.trait));
  const hpGain = rolled + (modifier(scores.con) - modifier(pc.abilities.con)) * level;

  const subPick = plan.getsSubclass ? { subclass: sub.name.trim(), subclassId: sub.srd ? cls!.subclass!.id : undefined } : {};
  const next: ClassEntry[] = target.kind === 'advance' ? classes.map((c, i) => (i === target.index ? { ...c, level: classLevel, hitDie, ...subPick } : c)) : [...classes, { ...entry, level: 1, hitDie, ...subPick }];

  const invocations = (choices.invocations ?? []).map((p) => ({ inv: rules.invocations.find((i) => i.name === p.name)!, choice: p.choice })).filter((p) => p.inv);
  const feat = plan.asi && mode === 'feat' ? choices.asi?.feat : undefined;
  const featRules = rulesFeat(rules, feat);
  const added: Feature[] = [
    ...kept.map(({ trait, source }) => {
      const f = rules.toFeature(trait, source, cls, classLevel, scores);
      return choices.arcanumSpell && arcanumLevel(f.name) === plan.arcanum ? { ...f, spell: choices.arcanumSpell } : f;
    }),
    ...(boonPick ? [pactBoonFeature(boonPick)] : []),
    ...invocations.map(({ inv, choice }) => invocationFeature(inv, choice)),
    ...(!cls && choices.custom?.name.trim() ? [{ id: newId(), name: choices.custom.name.trim(), source: single ? 'Class' : entry.className || 'Class', text: choices.custom.text, uses: usesFromText(choices.custom.text), action: actionKind(choices.custom.text) } as Feature] : []),
    ...(feat && !featRules && feat.name.trim() ? [plainFeat(feat)] : []),
  ];
  const replacing = choices.replacing ?? null;
  const traits = (pc.traits ?? []).filter((f) => !settled.replaced.includes(f.id) && f.id !== replacing);
  // Spells a boon or invocation adds to their list (Find Familiar, Compulsion), and a Pact of the Tome's cantrips.
  const spellLevel = helpers.spellLevel ?? (() => 1);
  const granted = [boonPick?.learns, ...invocations.map((p) => p.inv.learns)].filter((n): n is string => Boolean(n)).map((name) => ({ name, level: spellLevel(name) }));
  const learned = [...(choices.spells ?? []), ...(choices.tome ?? []), ...granted].map((s) => ({ ...s, prepared: true, className: entry.className }));
  const known = (s: { name: string }) => pc.spells.some((p) => p.name.toLowerCase() === s.name.toLowerCase() && (single || (p.className ?? classes[0]!.className) === entry.className));
  // Taking up a second class: the spells they have are the first one's (so each is cast with its own ability).
  const theirs = !multi && joining && (rules.multiclass.castingAbility(classes[0]!) || pc.spellcasting) ? pc.spells.map((s) => (s.className ? s : { ...s, className: classes[0]!.className })) : pc.spells;
  const proficiencies = joined ? rules.multiclass.addProficiencies(pc.proficiencies ?? '', joined).replace('One Musical Instrument', choices.instrument?.trim() || 'One Musical Instrument') : (pc.proficiencies ?? '');
  const hp = { ...pc.hp, max: pc.hp.max + hpGain, current: pc.hp.current + hpGain };
  const changes: Partial<PlayerCharacter> = single
    ? {
        level,
        hp,
        abilities: scores,
        traits: mergeFeatures(rules.refreshFeatures(traits, next, scores), added),
        slots: cls ? rules.slotsAt(cls, level, pc.slots) : pc.slots,
        ...(rules.isPactCaster(cls) ? { pact: rules.pactAt(cls, level, pc.pact?.used) } : {}),
        spells: [...pc.spells, ...learned.filter((s) => !known(s))],
        hitDie,
        ...subPick,
      }
    : {
        ...rules.multiclass.changeClasses(pc, next),
        hp,
        abilities: scores,
        traits: mergeFeatures(rules.refreshFeatures(traits, next, scores), added),
        spells: [...theirs, ...learned.filter((s) => !known(s))],
        ...(joined ? { proficiencies, ...(choices.skill ? { skills: [...pc.skills, choices.skill] } : {}) } : {}),
      };

  let sheet: PlayerCharacter = { ...pc, ...changes };
  // 2024: what their species brings at the level (later traits, a lineage's spells, Alert growing; Dwarven Toughness is below, with the other features' hit points).
  if (rules.feats.length && rules.creation.abilityBonuses === 'background') {
    const origin = originLevelUp({ ...sheet, level: pc.level }, level);
    delete origin.hp;
    sheet = { ...sheet, ...origin };
  }
  // Armor Class follows the scores and the features gained (before feats: Defense adds its own +1).
  const item = helpers.item;
  const acDelta = item ? sheetArmorClass(sheet, item) - sheetArmorClass(pc, item) : 0;
  sheet = { ...sheet, ac: pc.ac + acDelta };
  // Feats, with what they do: the improvement's or Epic Boon's, and Fighting Style feats.
  const taking = [...(featRules ? [{ feat: featRules, choices: feat?.choices ?? {} }] : []), ...(choices.styles ?? []).map((p) => ({ feat: rulesFeat(rules, p), choices: p.choices ?? {} }))].filter((t): t is { feat: Feat2024; choices: FeatChoices } => Boolean(t.feat));
  for (const t of taking) {
    const abilities = sheet.abilities;
    sheet = { ...sheet, ...takeFeat(sheet, t.feat, t.choices, item) };
    // A feat's increase moves Armor Class as a score does (Dexterity in light armor, Unarmored Defense).
    if (item && sheet.abilities !== abilities) sheet = { ...sheet, ac: sheet.ac + sheetArmorClass(sheet, item) - sheetArmorClass({ ...sheet, abilities }, item) };
  }
  if (taking.length) sheet = { ...sheet, traits: rules.refreshFeatures(sheet.traits ?? [], next, sheet.abilities) };
  // The class's picks: Expertise, weapons mastered, an order (each only if picked).
  if (choices.expertise?.length) sheet = { ...sheet, expertise: withExpertise(sheet, plan.expertise, choices.expertise) };
  if (choices.languages?.length) sheet = { ...sheet, proficiencies: withLanguages(sheet.proficiencies, plan.languages, choices.languages) };
  if (plan.favored && (choices.favored?.enemy?.length || choices.favored?.terrain?.length)) sheet = { ...sheet, traits: addFavored(addFavored(sheet.traits ?? [], 'enemy', choices.favored.enemy), 'terrain', choices.favored.terrain) };
  if (choices.masteries?.length) sheet = { ...sheet, masteries: withMasteries(rules, sheet.masteries, choices.masteries.filter((w) => masteryOptions(rules, sheet).includes(w)), plan.masteries.after) };
  const order = choices.order ? plan.orders.find((o) => o.id === choices.order) : undefined;
  if (order) sheet = { ...sheet, ...applyOrder(sheet, order.feature, order.id) };
  // Hit points features add (Dwarven Toughness, Draconic Resilience).
  const extra = featureHp(sheet) - featureHp(pc);
  if (extra) sheet = { ...sheet, hp: { ...sheet.hp, max: sheet.hp.max + extra, current: sheet.hp.current + extra } };

  const keys = new Set([...Object.keys(changes), 'ac', ...(sheet.hp !== hp ? ['hp'] : []), ...(sheet.traits !== changes.traits ? ['traits'] : []), ...(sheet.spells !== changes.spells ? ['spells'] : []), ...(sheet.abilities !== scores ? ['abilities'] : []), ...(sheet.initiativeBonus !== pc.initiativeBonus ? ['initiativeBonus'] : []), ...(sheet.skills !== pc.skills ? ['skills'] : []), ...(sheet.proficiencies !== pc.proficiencies ? ['proficiencies'] : []), ...(sheet.attacks !== pc.attacks ? ['attacks'] : []), ...(sheet.spellcasting !== pc.spellcasting ? ['spellcasting'] : []), ...(sheet.expertise !== pc.expertise ? ['expertise'] : []), ...(sheet.masteries !== pc.masteries ? ['masteries'] : [])]);
  const out = Object.fromEntries([...keys].map((k) => [k, sheet[k as keyof PlayerCharacter]])) as Partial<PlayerCharacter>;
  const newTraits = (out.traits ?? pc.traits ?? []).filter((t) => !(pc.traits ?? []).some((x) => x.id === t.id));
  return { changes: out, hpGain: sheet.hp.max - pc.hp.max, added: newTraits };
}
