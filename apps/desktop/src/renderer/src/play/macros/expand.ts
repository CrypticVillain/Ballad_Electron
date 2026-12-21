import type { Ability, Monster, PlayerCharacter } from '@/lib/model';
import { initiative, modifier, passive, proficiencyBonus, saveBonus, skillBonus, SKILLS, spellAttack, spellSaveDc } from '@/lib/tabletop';

/**
 * Play → macros (pure, with tests beside it): what a macro asks as it runs
 * (`?{Bonus|0}`: a question, and its answer if none is given), and its lines
 * with the character's values (`@{str_mod}`, `@{prof}`, `@{perception}`) and
 * the answers put in. A name the sheet doesn't have, or a value it needs
 * from a character no one picked, is an error that says so: never a roll
 * made with something else in its place. A number put in after a + or a −
 * keeps the sum right ("1d20+@{str_mod}" with −1 is "1d20-1").
 */

export type Prompt = { label: string; fallback: string };

/** A character's values, by name (lowercase, words joined by _). */
export type Values = { name: string; values: Record<string, number | string | null> };

const ABILITIES: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const LONG: Record<Ability, string> = { str: 'strength', dex: 'dexterity', con: 'constitution', int: 'intelligence', wis: 'wisdom', cha: 'charisma' };

const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** A party member's values: abilities (`str`, `str_mod`, `str_save`, and `strength_mod`…), skills, `prof`, `level`, `ac`, `hp`… */
export function pcValues(pc: PlayerCharacter): Values {
  const v: Values['values'] = {
    name: pc.name || 'Unnamed',
    level: pc.level,
    prof: proficiencyBonus(pc.level),
    ac: pc.ac,
    hp: pc.hp.current,
    max_hp: pc.hp.max,
    temp_hp: pc.hp.temp,
    speed: pc.speed,
    initiative: initiative(pc),
    spell_dc: spellSaveDc(pc),
    spell_attack: spellAttack(pc),
    spell_mod: pc.spellcasting ? modifier(pc.abilities[pc.spellcasting]) : null,
  };
  for (const a of ABILITIES) {
    v[a] = pc.abilities[a];
    v[`${a}_mod`] = modifier(pc.abilities[a]);
    v[`${a}_save`] = saveBonus(pc, a);
  }
  for (const s of SKILLS) v[slug(s.name)] = skillBonus(pc, s.name);
  for (const s of ['Perception', 'Investigation', 'Insight']) v[`passive_${slug(s)}`] = passive(pc, s);
  return { name: pc.name || 'Unnamed', values: v };
}

/** A creature's values: its abilities (a save is its modifier), `ac`, `hp`. */
export function monsterValues(m: Monster): Values {
  const v: Values['values'] = { name: m.name || 'Creature', ac: m.ac, hp: m.hp };
  for (const a of ABILITIES) {
    v[a] = m.abilities[a];
    v[`${a}_mod`] = modifier(m.abilities[a]);
    v[`${a}_save`] = modifier(m.abilities[a]);
  }
  return { name: m.name || 'Creature', values: v };
}

/** Other names for the same values. */
function canonical(name: string): string {
  const n = slug(name);
  const aliases: Record<string, string> = { pb: 'prof', proficiency: 'prof', proficiency_bonus: 'prof', init: 'initiative', hp_max: 'max_hp', hit_points: 'hp', armor_class: 'ac', spell_save_dc: 'spell_dc', spell_attack_bonus: 'spell_attack' };
  if (aliases[n]) return aliases[n]!;
  for (const a of ABILITIES) if (n.startsWith(LONG[a])) return n.replace(LONG[a], a);
  return n;
}

/** Every value a sheet has, by name. */
const VALUE_NAMES = new Set([
  'name', 'level', 'prof', 'ac', 'hp', 'max_hp', 'temp_hp', 'speed', 'initiative', 'spell_dc', 'spell_attack', 'spell_mod',
  ...ABILITIES.flatMap((a) => [a, `${a}_mod`, `${a}_save`]),
  ...SKILLS.map((s) => slug(s.name)),
  'passive_perception', 'passive_investigation', 'passive_insight',
]);

const EXAMPLES = '@{str_mod}, @{dex_save}, @{prof}, @{perception}, @{ac} or @{level}';

type Part = { kind: 'text'; text: string } | { kind: 'value'; name: string } | { kind: 'ask'; label: string; fallback: string };

/** A macro's text in parts, or what's wrong with it (a brace left open, an empty name). */
function parse(text: string): Part[] | { error: string } {
  const out: Part[] = [];
  let at = 0;
  while (at < text.length) {
    const next = text.slice(at).search(/[@?]\{/);
    if (next < 0) {
      out.push({ kind: 'text', text: text.slice(at) });
      break;
    }
    if (next > 0) out.push({ kind: 'text', text: text.slice(at, at + next) });
    const start = at + next;
    const close = text.indexOf('}', start);
    const sign = text[start]!;
    if (close < 0) return { error: `${sign}{ is missing its }: write ${sign === '@' ? '@{str_mod}' : '?{Bonus|0}'}.` };
    const inner = text.slice(start + 2, close);
    if (sign === '@') {
      if (!inner.trim()) return { error: 'An @{} needs a name in it: @{str_mod}, @{prof}…' };
      out.push({ kind: 'value', name: inner });
    } else {
      const [label, ...rest] = inner.split('|');
      if (!label!.trim()) return { error: 'A ?{} needs a question in it: ?{Bonus|0}.' };
      out.push({ kind: 'ask', label: label!.trim(), fallback: rest.join('|').trim() });
    }
    at = close + 1;
  }
  return out;
}

/** What's wrong with a macro's text, before it runs (a brace left open, a name no sheet has), or null. */
export function checkMacro(text: string): string | null {
  const parts = parse(text);
  if ('error' in parts) return parts.error;
  const unknown = parts.find((p) => p.kind === 'value' && !VALUE_NAMES.has(canonical(p.name)));
  return unknown && unknown.kind === 'value' ? `There’s no @{${unknown.name.trim()}} on a sheet. Try ${EXAMPLES}.` : null;
}

/** What a macro asks as it runs (each question once, in order), or what's wrong with its text. */
export function promptsOf(text: string): Prompt[] | { error: string } {
  const parts = parse(text);
  if ('error' in parts) return parts;
  const out: Prompt[] = [];
  for (const p of parts) if (p.kind === 'ask' && !out.some((x) => x.label === p.label)) out.push({ label: p.label, fallback: p.fallback });
  return out;
}

const EXPRESSION = /^[\s\ddkhl+-]+$/i;

/**
 * A value put in after what's there so far: after a + or a −, a signed
 * number (or sum) keeps the arithmetic right ("+-1" is "-1", "--2" is "+2",
 * "-(1+1d4)" is "-1-1d4").
 */
function join(before: string, value: string): string {
  const op = /([+-])\s*$/.exec(before);
  const v = value.trim();
  if (!op || !EXPRESSION.test(v) || !/\d/.test(v)) return before + value;
  const head = before.slice(0, op.index);
  const terms = v.replace(/\s+/g, '').match(/[+-]?[^+-]+/g) ?? [];
  if (op[1] === '+') return /^[+-]/.test(v) ? head + terms.join('') : before + value;
  // After a minus: each term the other way round.
  if (terms.length === 1 && !/^[+-]/.test(terms[0]!)) return before + value;
  return head + terms.map((t) => (t.startsWith('-') ? `+${t.slice(1)}` : `-${t.replace(/^\+/, '')}`)).join('');
}

/**
 * A macro's lines, ready for the chat: the character's values and the
 * answers put in (an answer left empty: its fallback). Blank lines are left
 * out. An error says what's wrong, and nothing is sent.
 */
export function expandMacro(text: string, character: Values | null, answers: Record<string, string> = {}): { lines: string[] } | { error: string } {
  const parts = parse(text);
  if ('error' in parts) return parts;
  let out = '';
  for (const p of parts) {
    if (p.kind === 'text') out += p.text;
    else if (p.kind === 'ask') out = join(out, (answers[p.label] ?? '').trim() || p.fallback);
    else {
      const name = canonical(p.name);
      if (!character) return { error: `@{${p.name.trim()}} needs a character: pick your token on the board, or open Sheet and pick whose.` };
      if (!(name in character.values)) return { error: `There’s no @{${p.name.trim()}} on a sheet. Try ${EXAMPLES}.` };
      const value = character.values[name];
      if (value === null || value === undefined) return { error: `${character.name} has no @{${p.name.trim()}}${name.startsWith('spell') ? ': they don’t cast spells' : ''}.` };
      out = join(out, String(value));
    }
  }
  const lines = out
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length ? { lines } : { error: 'The macro has nothing in it to send.' };
}
