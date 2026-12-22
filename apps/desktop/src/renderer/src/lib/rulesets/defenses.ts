/**
 * defenses.ts — damage resistance, vulnerability and immunity as data (pure;
 * tests in defenses.test.ts): read from a creature's stat block (its Damage
 * Resistances, Immunities and Vulnerabilities lines, as the Library writes
 * them), from a character's species traits (a tiefling's fire, a dwarf's
 * poison, a dragonborn's ancestry), from Rage while they're raging, and as
 * typed in by hand. Play's Apply suggests what a hit does to each target
 * (half, double, none) and why; the table can still pick any option.
 *
 * Both rulesets read alike: 2014 stat blocks qualify some ("from nonmagical
 * attacks"); those are listed with their words but don't decide the
 * suggestion, since a card doesn't know if its attack was magical.
 */

export const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'] as const;
export type DamageType = (typeof DAMAGE_TYPES)[number];

/** One defense: the type, words that limit it ("from nonmagical attacks"), and where it's from ("Stat Block", "Hellish Resistance"). */
export type Defense = { type: DamageType; note?: string; from: string };
export type Defenses = { resist: Defense[]; immune: Defense[]; vulnerable: Defense[] };
/** As typed in by hand (a creature's, a character's), in a stat block's words: "fire, cold". */
export type DefenseText = { resist?: string; immune?: string; vulnerable?: string };

export const noDefenses = (): Defenses => ({ resist: [], immune: [], vulnerable: [] });

const TYPE_WORD = new RegExp(`\\b(${DAMAGE_TYPES.join('|')})\\b`, 'gi');
const typesIn = (text: string): DamageType[] => [...new Set([...text.matchAll(TYPE_WORD)].map((m) => m[1]!.toLowerCase() as DamageType))];
/** Where a stat block's words start limiting a defense. */
const QUALIFIER = /\b(from|while|except|that|if|when|unless)\b|\(|nonmagical/i;

/** A damage type in a roll's words ("fire", "magical slashing"), if one. */
export const damageTypeOf = (text: string | undefined): DamageType | null => (text ? (typesIn(text)[0] ?? null) : null);

/**
 * A stat block's line of defenses ("cold; bludgeoning, piercing, and
 * slashing from nonmagical attacks"): each type, with its limiting words.
 * "Damage from nonmagical weapons" alone is bludgeoning, piercing and slashing.
 */
export function parseDefenseLine(line: string | undefined, from: string): Defense[] {
  const out: Defense[] = [];
  for (const part of (line ?? '').split(';')) {
    const text = part.trim();
    if (!text) continue;
    const q = QUALIFIER.exec(text);
    const head = q ? text.slice(0, q.index) : text;
    let types = typesIn(head);
    if (!types.length && q && /weapon|attack/i.test(text)) types = ['bludgeoning', 'piercing', 'slashing'];
    const note = q ? text.slice(q.index).replace(/\s+/g, ' ').trim() : '';
    for (const type of types) if (!out.some((d) => d.type === type)) out.push({ type, from, ...(note ? { note } : {}) });
  }
  return out;
}

/** A Bestiary creature's defenses, from its traits' lines ("Damage Resistances fire"). */
export function statBlockDefenses(traits: string | undefined): Defenses {
  const line = (label: string) => new RegExp(`^\\s*Damage ${label}\\s+(.+)$`, 'im').exec(traits ?? '')?.[1];
  return {
    resist: parseDefenseLine(line('Resistances'), 'Stat Block'),
    immune: parseDefenseLine(line('Immunities'), 'Stat Block'),
    vulnerable: parseDefenseLine(line('Vulnerabilities'), 'Stat Block'),
  };
}

/** Defenses typed in by hand. */
export const handDefenses = (text: DefenseText | null | undefined, from = 'Added By Hand'): Defenses => ({
  resist: parseDefenseLine(text?.resist, from),
  immune: parseDefenseLine(text?.immune, from),
  vulnerable: parseDefenseLine(text?.vulnerable, from),
});

/** The dragon colors' damage types (Draconic Ancestry, both rulesets). */
const DRAGONS: Record<string, DamageType> = { black: 'acid', blue: 'lightning', brass: 'fire', bronze: 'lightning', copper: 'acid', gold: 'fire', green: 'poison', red: 'fire', silver: 'cold', white: 'cold' };

/** A dragonborn's ancestry's damage type: from a trait's words ("Draconic Ancestry: Red (Fire)", "Red dragon: Fire damage") or their lineage. */
function ancestryType(traits: { name: string; text: string; choice?: string }[], lineageId?: string): DamageType | null {
  const named = /Draconic Ancestry:\s*\w+\s*\((\w+)\)/i.exec(traits.map((t) => t.text).join('\n'))?.[1];
  if (named && typesIn(named)[0]) return typesIn(named)[0]!;
  if (lineageId && DRAGONS[lineageId.toLowerCase()]) return DRAGONS[lineageId.toLowerCase()]!;
  for (const t of traits.filter((x) => /ancestry/i.test(x.name))) {
    const color = Object.keys(DRAGONS).find((c) => new RegExp(`\\b${c}\\b`, 'i').test(`${t.name} ${t.choice ?? ''} ${t.text.split('\n')[0]}`));
    if (color) return DRAGONS[color]!;
  }
  return null;
}

/**
 * A character's resistances from their species' traits: "Resistance to Fire
 * damage" (Hellish Resistance, a Fiendish Legacy), "resistance against
 * poison damage" (Dwarven Resilience), and a dragonborn's to their
 * ancestry's type. `species`: whether a trait is a species' (by its source).
 */
export function speciesDefenses(traits: { name: string; source: string; text: string; choice?: string }[] | undefined, species: (source: string) => boolean, lineageId?: string): Defense[] {
  const mine = (traits ?? []).filter((t) => species(t.source));
  const out: Defense[] = [];
  const add = (type: DamageType, from: string) => !out.some((d) => d.type === type) && out.push({ type, from });
  for (const t of mine) {
    for (const m of t.text.matchAll(/resistan(?:ce|t)\s+(?:to|against)\s+([^.]*)/gi)) {
      const clause = m[1]!;
      if (/draconic ancestry|ancestry/i.test(clause)) {
        const type = ancestryType(mine, lineageId);
        if (type) add(type, t.name);
        continue;
      }
      for (const type of typesIn(clause.split(/\bdamage\b(?!\s+and|\s*,)/i)[0]!)) add(type, t.name);
    }
  }
  return out;
}

/** Rage (while raging): Bludgeoning, Piercing and Slashing. */
export const rageDefenses = (): Defense[] => (['bludgeoning', 'piercing', 'slashing'] as const).map((type) => ({ type, from: 'Rage' }));

/** Several sources' defenses as one. */
export function mergeDefenses(...all: (Defenses | null | undefined)[]): Defenses {
  const out = noDefenses();
  for (const d of all) {
    if (!d) continue;
    out.resist.push(...d.resist);
    out.immune.push(...d.immune);
    out.vulnerable.push(...d.vulnerable);
  }
  return out;
}

/** How a damage type comes out against defenses: how much of it to take, and why (null: no defense of theirs touches it). */
export type DefenseCall = { how: 'full' | 'none' | 'half' | 'double' | 'halfDouble'; reason: string; maybe: string[] };

const why = (word: string, d: Defense) => `${word} to ${d.type} (${d.from}${d.note ? `, ${d.note}` : ''})`;

/**
 * What a hit of `type` does to them: immune, none; resistant, half;
 * vulnerable, double (both: half, then double). Defenses with limiting
 * words don't count but are said (`maybe`), for the table to judge.
 */
export function defenseCall(type: DamageType | null, d: Defenses): DefenseCall | null {
  if (!type) return null;
  const sure = (list: Defense[]) => list.filter((x) => x.type === type && !x.note);
  const maybe = [...d.immune, ...d.resist, ...d.vulnerable].filter((x) => x.type === type && x.note).map((x) => why(d.immune.includes(x) ? 'Immune' : d.resist.includes(x) ? 'Resistant' : 'Vulnerable', x));
  const immune = sure(d.immune)[0];
  if (immune) return { how: 'none', reason: why('Immune', immune), maybe };
  const resist = sure(d.resist)[0];
  const vulnerable = sure(d.vulnerable)[0];
  if (resist && vulnerable) return { how: 'halfDouble', reason: `${why('Resistant', resist)}; ${why('vulnerable', vulnerable)}`, maybe };
  if (resist) return { how: 'half', reason: why('Resistant', resist), maybe };
  if (vulnerable) return { how: 'double', reason: why('Vulnerable', vulnerable), maybe };
  return maybe.length ? { how: 'full', reason: '', maybe } : null;
}

/** Damage after a defense call (rounded down, as 5e rounds; resistance before vulnerability). */
export function afterDefense(amount: number, how: DefenseCall['how']): number {
  const n = Math.max(0, amount);
  if (how === 'none') return 0;
  if (how === 'half') return Math.floor(n / 2);
  if (how === 'double') return n * 2;
  if (how === 'halfDouble') return Math.floor(n / 2) * 2;
  return n;
}

/** Defenses said in a line, for a panel: "Resistant: fire (Hellish Resistance) · Immune: poison". */
export function defensesText(d: Defenses): string {
  const part = (label: string, list: Defense[]) => (list.length ? `${label}: ${list.map((x) => `${x.type}${x.note ? ` ${x.note}` : ''} (${x.from})`).join(', ')}` : '');
  return [part('Immune', d.immune), part('Resistant', d.resist), part('Vulnerable', d.vulnerable)].filter(Boolean).join(' · ');
}
