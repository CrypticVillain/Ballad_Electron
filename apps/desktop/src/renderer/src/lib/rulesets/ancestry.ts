import type { Trait } from '@/lib/compendium/classes';
import type { Ability, Feature, PlayerCharacter } from '@/lib/model';
import { ABILITY_NAME } from '@/lib/tabletop';
import type { RulesetId } from './ids';
import { speciesById } from './srd52/origins';

/**
 * ancestry.ts — a dragonborn's Draconic Ancestry, in both rulesets (pure;
 * tests in ancestry.test.ts): the dragon picked, kept on the sheet as
 * `lineageId` ('red') and written into the species' traits, which is where
 * defenses.ts reads the resistance from and Play reads the breath's damage type.
 *
 *   2014 (SRD 5.1)  the ancestry table: each dragon's damage type, the
 *                   breath's area (a 5 by 30 ft. line or a 15 ft. cone) and
 *                   its save (Dexterity, or Constitution for green, silver, white).
 *   2024 (SRD 5.2)  the damage type only: the breath is a 15-foot cone or a
 *                   30-foot line, picked each time, with a Dexterity save
 *                   (srd52/origins.ts' lineage options; the creator writes the
 *                   same words through speciesTraits).
 *
 * Picked in the creator and changed on the sheet (the Draconic Ancestry
 * feature's picker); it can also be left unpicked and the trait's words read.
 */

export type DraconicAncestry = { id: string; name: string; damageType: string; area?: string; save?: Ability };

const LINE = '5 by 30 ft. line';
const CONE = '15 ft. cone';

/** The SRD 5.1's Draconic Ancestry table. */
export const ANCESTRIES_2014: readonly DraconicAncestry[] = [
  { id: 'black', name: 'Black', damageType: 'Acid', area: LINE, save: 'dex' },
  { id: 'blue', name: 'Blue', damageType: 'Lightning', area: LINE, save: 'dex' },
  { id: 'brass', name: 'Brass', damageType: 'Fire', area: LINE, save: 'dex' },
  { id: 'bronze', name: 'Bronze', damageType: 'Lightning', area: LINE, save: 'dex' },
  { id: 'copper', name: 'Copper', damageType: 'Acid', area: LINE, save: 'dex' },
  { id: 'gold', name: 'Gold', damageType: 'Fire', area: CONE, save: 'dex' },
  { id: 'green', name: 'Green', damageType: 'Poison', area: CONE, save: 'con' },
  { id: 'red', name: 'Red', damageType: 'Fire', area: CONE, save: 'dex' },
  { id: 'silver', name: 'Silver', damageType: 'Cold', area: CONE, save: 'con' },
  { id: 'white', name: 'White', damageType: 'Cold', area: CONE, save: 'con' },
];

/** The ancestries a ruleset's dragonborn pick from. */
export function ancestriesFor(ruleset: RulesetId): readonly DraconicAncestry[] {
  if (ruleset === 'srd-5.1') return ANCESTRIES_2014;
  return (speciesById('dragonborn')?.lineage?.options ?? []).filter((o) => o.damageType).map((o) => ({ id: o.id, name: o.name, damageType: o.damageType! }));
}

export const ancestryById = (ruleset: RulesetId, id: string | null | undefined) => (id ? ancestriesFor(ruleset).find((a) => a.id === id) : undefined);

/** Whether a sheet is a dragonborn (by the species it was built from, else its name). */
export const isDragonborn = (pc: Pick<PlayerCharacter, 'speciesId' | 'species'>) => pc.speciesId === 'dragonborn' || /\bdragonborn\b/i.test(pc.species ?? '');

/** The traits an ancestry is written into. */
const ANCESTRY_TRAITS = ['Draconic Ancestry', 'Breath Weapon', 'Damage Resistance'];

/** The words an ancestry adds (so a new pick can take the old one's off). */
const ADDED = [/^Draconic Ancestry: \w+ \(\w+\)\..*$/, /^\w+ dragon: \w+ damage\b.*$/];
const strip = (text: string) =>
  text
    .split('\n\n')
    .filter((p) => !ADDED.some((re) => re.test(p.trim())))
    .join('\n\n');

/** A trait's words with an ancestry written in (none: its plain words). */
export function ancestryText(ruleset: RulesetId, name: string, text: string, a: DraconicAncestry | undefined): string {
  const plain = strip(text);
  if (!a || !ANCESTRY_TRAITS.includes(name)) return plain;
  const tag = `Draconic Ancestry: ${a.name} (${a.damageType}).`;
  if (ruleset === 'srd-5.1') {
    const breath = `${a.name} dragon: ${a.damageType} damage, ${a.area}, ${ABILITY_NAME[a.save!]} saving throw.`;
    if (name === 'Breath Weapon') return `${plain}\n\n${breath}`;
    if (name === 'Draconic Ancestry') return `${plain}\n\n${tag} Breath Weapon: ${a.area}, ${ABILITY_NAME[a.save!]} saving throw.`;
    return `${plain}\n\n${tag}`;
  }
  // 2024, as speciesTraits writes them.
  if (name === 'Draconic Ancestry') return `${a.name} dragon: ${a.damageType} damage.\n\n${plain}`;
  return `${plain}\n\n${tag}`;
}

/** A species' traits with an ancestry written in. */
export const withAncestryTraits = <T extends Trait>(ruleset: RulesetId, traits: T[], a: DraconicAncestry | undefined): T[] => traits.map((t) => (ANCESTRY_TRAITS.includes(t.name) ? { ...t, text: ancestryText(ruleset, t.name, t.text, a) } : t));

/**
 * An ancestry picked on a sheet (null: taken off): `lineageId`, and the
 * dragonborn's Draconic Ancestry, Breath Weapon and Damage Resistance
 * rewritten for it. Other features are left alone.
 */
export function applyAncestry(pc: Pick<PlayerCharacter, 'traits' | 'species'>, ruleset: RulesetId, id: string | null): Pick<PlayerCharacter, 'traits' | 'lineageId'> {
  const a = ancestryById(ruleset, id);
  const mine = (f: Feature) => ANCESTRY_TRAITS.includes(f.name) && (f.source === 'Species' || /dragonborn/i.test(f.source) || f.source === pc.species);
  const traits = (pc.traits ?? []).map((f) => (mine(f) ? { ...f, text: ancestryText(ruleset, f.name, f.text, a) } : f));
  return { traits, lineageId: a?.id };
}
