// Builds the 2024 rules' classes (SRD 5.2) into lib/rulesets/srd52/classes.json, for the 'srd-5.2' ruleset
// (lib/rulesets/srd52/classes.ts): the twelve classes with all 20 levels and one subclass each, and the
// warlock's Eldritch Invocation options.
// node scripts/srd52-classes.mjs
//
// The words come from the Library's 'srd-2024' class records (lib/library/open5e-classes.json, Open5e's
// SRD 5.2, CC-BY-4.0). Those records have each feature's text but not the class tables, so the tables
// (which feature comes at which level, proficiency, spell slots, cantrips, prepared spells and the class
// columns: Rages, Weapon Mastery, Sneak Attack, Focus Points, Sorcery Points, Invocations…) are written
// out below from the SRD 5.2's Features tables, and checked against them by hand. Where the records put a
// feature at the wrong level (the Monk's Deflect Attacks and Stunning Strike, Draconic Sorcery's Dragon
// Companion) or misspell it, the tables below win.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DESKTOP = join(dirname(fileURLToPath(import.meta.url)), '..');
const records = JSON.parse(readFileSync(join(DESKTOP, 'src/renderer/src/lib/library/open5e-classes.json'), 'utf8')).filter((r) => r.src === 'srd-2024');
const OUT = join(DESKTOP, 'src/renderer/src/lib/rulesets/srd52/classes.json');

/** The records' line-broken words ("Ar cane", "Na ture") put back together. */
const tidy = (s) =>
  s
    .replace(/\bAr ?cane\b/g, 'Arcane')
    .replace(/\bNa ture\b/g, 'Nature')
    .replace(/\bIn sight\b/g, 'Insight')
    .replace(/\bAr mor\b/g, 'Armor')
    .replace(/\bAr rows\b/g, 'Arrows')
    .replace(/\*\*([^*]+)\*\*/g, (m) => m)
    .trim();

const record = (name) => {
  const r = records.find((x) => x.name === name);
  if (!r) throw new Error(`No srd-2024 record for ${name}`);
  return r;
};
/** A feature's words from a record: by its name in the record (`from`), else its own. */
const words = (rec, name, from = name) => {
  const f = rec.features.find((x) => x.name === from);
  if (!f) throw new Error(`${rec.name} has no feature ${from}`);
  return tidy(f.text);
};

const SKILLS = ['Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History', 'Insight', 'Intimidation', 'Investigation', 'Medicine', 'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival'];

// ── Spell slots ─────────────────────────────────────────────────────────

/** The full casters' slots (and the Multiclass Spellcaster table's), by level. */
const FULL = [
  [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
];
const nine = (row) => Array.from({ length: 9 }, (_, i) => row[i] ?? 0);
const full = (level) => nine(FULL[level - 1]);
/** A Paladin's and a Ranger's own table (2024: from level 1): a full caster's at half their level, rounded up. */
const half = (level) => nine(FULL[Math.ceil(level / 2) - 1]);
/** Pact Magic: how many slots, all of one level (kept in the slot row at that level, as the 2014 data does). */
const PACT_SLOTS = [1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4];
const PACT_LEVEL = [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5];
const pact = (level) => nine([]).map((_, i) => (i + 1 === PACT_LEVEL[level - 1] ? PACT_SLOTS[level - 1] : 0));

// ── The class columns, level 1 to 20 ────────────────────────────────────

const by = (steps) => (level) => steps.filter(([from]) => level >= from).at(-1)[1];
const PREPARED_FULL = [4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22];
const PREPARED_HALF = [2, 3, 4, 5, 6, 6, 7, 7, 9, 9, 10, 10, 11, 11, 12, 12, 14, 14, 15, 15];

/**
 * Each class: its table (feature names by level, in the order the SRD lists them; the subclass's
 * levels; cantrips, prepared spells and slots by level; the class columns as `extra`) and what it
 * trains a character in. `asi`: the levels with Ability Score Improvement. Level 19 is every class's
 * Epic Boon. Names as the sheet shows them; `from` reads another name's words in the records.
 */
const CLASSES = [
  {
    id: 'barbarian',
    hitDie: 12,
    saves: ['str', 'con'],
    proficiencies: ['Simple Weapons', 'Martial Weapons', 'Light Armor', 'Medium Armor', 'Shields'],
    spellcasting: null,
    subclass: ['path-of-the-berserker', 'Path of the Berserker', { 3: ['Frenzy'], 6: ['Mindless Rage'], 10: ['Retaliation'], 14: ['Intimidating Presence'] }],
    features: {
      1: ['Rage', 'Unarmored Defense', 'Weapon Mastery'],
      2: ['Danger Sense', 'Reckless Attack'],
      3: ['Primal Knowledge'],
      5: ['Extra Attack', 'Fast Movement'],
      7: ['Feral Instinct', 'Instinctive Pounce'],
      9: ['Brutal Strike'],
      11: ['Relentless Rage'],
      13: ['Improved Brutal Strike'],
      15: ['Persistent Rage'],
      17: [['Improved Brutal Strike (2d10)', 'Improved Brutal Strike (Enhanced)']],
      18: ['Indomitable Might'],
      20: ['Primal Champion'],
    },
    asi: [4, 8, 12, 16],
    extra: (l) => ({ rages: by([[1, 2], [3, 3], [6, 4], [12, 5], [17, 6]])(l), rage_damage: by([[1, 2], [9, 3], [16, 4]])(l), weapon_mastery: by([[1, 2], [4, 3], [10, 4]])(l) }),
  },
  {
    id: 'bard',
    hitDie: 8,
    saves: ['dex', 'cha'],
    proficiencies: ['Simple Weapons', 'Light Armor', 'Three Musical Instruments'],
    skills: { choose: 3, from: SKILLS },
    spellcasting: 'cha',
    subclass: ['college-of-lore', 'College of Lore', { 3: ['Bonus Proficiencies', 'Cutting Words'], 6: ['Magical Discoveries'], 14: ['Peerless Skill'] }],
    features: {
      1: ['Bardic Inspiration', 'Spellcasting'],
      2: ['Expertise', 'Jack of All Trades'],
      5: ['Font of Inspiration'],
      7: ['Countercharm'],
      // The records have Expertise once, at 2; the table has it again at 9 (two more skills).
      9: ['Expertise'],
      10: ['Magical Secrets'],
      18: ['Superior Inspiration'],
      20: ['Words of Creation'],
    },
    asi: [4, 8, 12, 16],
    cantrips: by([[1, 2], [4, 3], [10, 4]]),
    prepared: (l) => PREPARED_FULL[l - 1],
    slots: full,
    extra: (l) => ({ bardic_die: by([[1, 6], [5, 8], [10, 10], [15, 12]])(l) }),
  },
  {
    id: 'cleric',
    hitDie: 8,
    saves: ['wis', 'cha'],
    proficiencies: ['Simple Weapons', 'Light Armor', 'Medium Armor', 'Shields'],
    spellcasting: 'wis',
    core: 'Cleric Subclasses',
    subclass: ['life-domain', 'Life Domain', { 3: ['Disciple of Life', 'Life Domain Spells', 'Preserve Life'], 6: ['Blessed Healer'], 17: ['Supreme Healing'] }],
    features: {
      1: ['Spellcasting', 'Divine Order'],
      2: ['Channel Divinity'],
      5: ['Sear Undead'],
      7: ['Blessed Strikes'],
      10: ['Divine Intervention'],
      14: ['Improved Blessed Strikes'],
      20: ['Greater Divine Intervention'],
    },
    asi: [4, 8, 12, 16],
    cantrips: by([[1, 3], [4, 4], [10, 5]]),
    prepared: (l) => PREPARED_FULL[l - 1],
    slots: full,
    extra: (l) => ({ channel_divinity: l < 2 ? 0 : by([[2, 2], [6, 3], [18, 4]])(l) }),
  },
  {
    id: 'druid',
    hitDie: 8,
    saves: ['int', 'wis'],
    proficiencies: ['Simple Weapons', 'Light Armor', 'Shields', 'Herbalism Kit'],
    spellcasting: 'wis',
    subclass: ['circle-of-the-land', 'Circle of the Land', { 3: ["Circle of the Land Spells", "Land's Aid"], 6: ['Natural Recovery'], 10: ["Nature's Ward"], 14: ["Nature's Sanctuary"] }],
    features: {
      1: ['Spellcasting', 'Druidic', 'Primal Order'],
      2: ['Wild Shape', 'Wild Companion'],
      5: ['Wild Resurgence'],
      7: ['Elemental Fury'],
      15: ['Improved Elemental Fury'],
      18: ['Beast Spells'],
      20: ['Archdruid'],
    },
    asi: [4, 8, 12, 16],
    cantrips: by([[1, 2], [4, 3], [10, 4]]),
    prepared: (l) => PREPARED_FULL[l - 1],
    slots: full,
    // Wild Shape's Beast Shapes table: known forms and the highest Challenge Rating (0.25 for 1/4), a Fly Speed from 8.
    extra: (l) => ({ wild_shape: l < 2 ? 0 : by([[2, 2], [6, 3], [17, 4]])(l), wild_shape_forms: l < 2 ? 0 : by([[2, 4], [4, 6], [8, 8]])(l), wild_shape_cr: l < 2 ? 0 : by([[2, 0.25], [4, 0.5], [8, 1]])(l) }),
  },
  {
    id: 'fighter',
    hitDie: 10,
    saves: ['str', 'con'],
    proficiencies: ['Simple Weapons', 'Martial Weapons', 'Light Armor', 'Medium Armor', 'Heavy Armor', 'Shields'],
    spellcasting: null,
    subclass: ['champion', 'Champion', { 3: ['Improved Critical', 'Remarkable Athlete'], 7: ['Additional Fighting Style'], 10: ['Heroic Warrior'], 15: ['Superior Critical'], 18: ['Survivor'] }],
    features: {
      1: ['Fighting Style', 'Second Wind', 'Weapon Mastery'],
      2: ['Action Surge', 'Tactical Mind'],
      5: ['Extra Attack', 'Tactical Shift'],
      9: ['Indomitable', 'Tactical Master'],
      11: ['Two Extra Attacks'],
      13: [['Studied Attacks', 'Studdied Attacks']],
      20: ['Three Extra Attacks'],
    },
    asi: [4, 6, 8, 12, 14, 16],
    extra: (l) => ({
      second_wind: by([[1, 2], [4, 3], [10, 4]])(l),
      weapon_mastery: by([[1, 3], [4, 4], [10, 5], [16, 6]])(l),
      action_surge: l < 2 ? 0 : l >= 17 ? 2 : 1,
      indomitable: l < 9 ? 0 : by([[9, 1], [13, 2], [17, 3]])(l),
    }),
  },
  {
    id: 'monk',
    hitDie: 8,
    saves: ['str', 'dex'],
    proficiencies: ['Simple Weapons', 'Martial Weapons (Light)', "Artisan's Tools or a Musical Instrument (one)"],
    spellcasting: null,
    subclass: ['warrior-of-the-open-hand', 'Warrior of the Open Hand', { 3: ['Open Hand Technique'], 6: ['Wholeness of Body'], 11: ['Fleet Step'], 17: ['Quivering Palm'] }],
    features: {
      1: ['Martial Arts', 'Unarmored Defense'],
      2: [["Monk's Focus"], ['Unarmored Movement', 'Unarmoed Movement'], ['Uncanny Metabolism']],
      3: ['Deflect Attacks'],
      4: ['Slow Fall'],
      5: ['Extra Attack', 'Stunning Strike'],
      6: ['Empowered Strikes'],
      7: ['Evasion'],
      9: ['Acrobatic Movement'],
      10: ['Heightened Focus', 'Self-Restoration'],
      13: ['Deflect Energy'],
      14: ['Disciplined Survivor'],
      15: ['Perfect Focus'],
      18: ['Superior Defense'],
      20: ['Body and Mind'],
    },
    asi: [4, 8, 12, 16],
    extra: (l) => ({ martial_arts: by([[1, 6], [5, 8], [11, 10], [17, 12]])(l), focus_points: l < 2 ? 0 : l, unarmored_movement: l < 2 ? 0 : by([[2, 10], [6, 15], [10, 20], [14, 25], [18, 30]])(l) }),
  },
  {
    id: 'paladin',
    hitDie: 10,
    saves: ['wis', 'cha'],
    proficiencies: ['Simple Weapons', 'Martial Weapons', 'Light Armor', 'Medium Armor', 'Heavy Armor', 'Shields'],
    spellcasting: 'cha',
    subclass: ['oath-of-devotion', 'Oath of Devotion', { 3: ['Oath of Devotion Spells', 'Sacred Weapon'], 7: ['Aura of Devotion'], 15: ['Smite of Protection'], 20: ['Holy Nimbus'] }],
    features: {
      1: ['Lay On Hands', 'Spellcasting', 'Weapon Mastery'],
      2: ['Fighting Style', "Paladin's Smite"],
      3: ['Channel Divinity'],
      5: ['Extra Attack', 'Faithful Steed'],
      6: ['Aura of Protection'],
      9: ['Abjure Foes'],
      10: ['Aura of Courage'],
      11: ['Radiant Strikes'],
      14: ['Restoring Touch'],
      18: ['Aura Expansion'],
    },
    asi: [4, 8, 12, 16],
    cantrips: () => 0,
    prepared: (l) => PREPARED_HALF[l - 1],
    slots: half,
    extra: (l) => ({ channel_divinity: l < 3 ? 0 : l >= 11 ? 3 : 2, weapon_mastery: 2 }),
  },
  {
    id: 'ranger',
    hitDie: 10,
    saves: ['str', 'dex'],
    proficiencies: ['Simple Weapons', 'Martial Weapons', 'Light Armor', 'Medium Armor', 'Shields'],
    spellcasting: 'wis',
    subclass: ['hunter', 'Hunter', { 3: ["Hunter's Lore", "Hunter's Prey"], 7: ['Defensive Tactics'], 11: ["Superior Hunter's Prey"], 15: ["Superior Hunter's Defense"] }],
    features: {
      1: ['Spellcasting', 'Favored Enemy', 'Weapon Mastery'],
      2: ['Deft Explorer', 'Fighting Style'],
      5: ['Extra Attack'],
      6: ['Roving'],
      9: ['Expertise'],
      10: ['Tireless'],
      13: ['Relentless Hunter'],
      14: ["Nature's Veil"],
      17: ['Precise Hunter'],
      18: ['Feral Senses'],
      20: ['Foe Slayer'],
    },
    asi: [4, 8, 12, 16],
    cantrips: () => 0,
    prepared: (l) => PREPARED_HALF[l - 1],
    slots: half,
    extra: (l) => ({ favored_enemy: by([[1, 2], [5, 3], [9, 4], [13, 5], [17, 6]])(l), weapon_mastery: 2 }),
  },
  {
    id: 'rogue',
    hitDie: 8,
    saves: ['dex', 'int'],
    proficiencies: ['Simple Weapons', 'Martial Weapons (Finesse or Light)', 'Light Armor', "Thieves' Tools"],
    spellcasting: null,
    subclass: ['thief', 'Thief', { 3: ['Fast Hands', 'Second-Story Work'], 9: ['Supreme Sneak'], 13: ['Use Magic Device'], 17: ["Thief's Reflexes"] }],
    features: {
      1: ['Expertise', 'Sneak Attack', "Thieves' Cant", 'Weapon Mastery'],
      2: ['Cunning Action'],
      3: ['Steady Aim'],
      5: ['Cunning Strike', 'Uncanny Dodge'],
      // The records have Expertise once, at 1; the table has it again at 6 (two more skills).
      6: ['Expertise'],
      7: ['Evasion', 'Reliable Talent'],
      11: ['Improved Cunning Strike'],
      14: ['Devious Strikes'],
      15: ['Slippery Mind'],
      18: ['Elusive'],
      20: ['Stroke of Luck'],
    },
    asi: [4, 8, 10, 12, 16],
    extra: (l) => ({ sneak_attack: Math.ceil(l / 2), weapon_mastery: 2 }),
  },
  {
    id: 'sorcerer',
    hitDie: 6,
    saves: ['con', 'cha'],
    proficiencies: ['Simple Weapons'],
    spellcasting: 'cha',
    subclass: ['draconic-sorcery', 'Draconic Sorcery', { 3: ['Draconic Resilience', 'Draconic Spells'], 6: ['Elemental Affinity'], 14: ['Dragon Wings'], 18: ['Dragon Companion'] }],
    features: {
      1: ['Spellcasting', 'Innate Sorcery'],
      2: ['Font of Magic', 'Metamagic'],
      5: ['Sorcerous Restoration'],
      7: ['Sorcery Incarnate'],
      20: ['Arcane Apotheosis'],
    },
    asi: [4, 8, 12, 16],
    cantrips: by([[1, 4], [4, 5], [10, 6]]),
    prepared: (l) => [2, 4, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22][l - 1],
    slots: full,
    extra: (l) => ({ sorcery_points: l < 2 ? 0 : l, metamagic: l < 2 ? 0 : by([[2, 2], [10, 4], [17, 6]])(l) }),
  },
  {
    id: 'warlock',
    hitDie: 8,
    saves: ['wis', 'cha'],
    proficiencies: ['Simple Weapons', 'Light Armor'],
    spellcasting: 'cha',
    subclass: ['fiend-patron', 'Fiend Patron', { 3: ["Dark One's Blessing", 'Fiend Spells'], 6: ["Dark One's Own Luck"], 10: ['Fiendish Resilience'], 14: ['Hurl Through Hell'] }],
    features: {
      1: ['Eldritch Invocations', 'Pact Magic'],
      2: [['Magical Cunning', 'Magic Cunning']],
      9: ['Contact Patron'],
      11: [['Mystic Arcanum (Level 6)', 'Mystic Arcanum']],
      13: [['Mystic Arcanum (Level 7)', 'Mystic Arcanum']],
      15: [['Mystic Arcanum (Level 8)', 'Mystic Arcanum']],
      17: [['Mystic Arcanum (Level 9)', 'Mystic Arcanum']],
      20: ['Eldritch Master'],
    },
    asi: [4, 8, 12, 16],
    cantrips: by([[1, 2], [4, 3], [10, 4]]),
    prepared: (l) => [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15][l - 1],
    slots: pact,
    extra: (l) => ({ invocations: [1, 3, 3, 3, 5, 5, 6, 6, 7, 7, 7, 8, 8, 8, 9, 9, 9, 10, 10, 10][l - 1], pact_slots: PACT_SLOTS[l - 1], slot_level: PACT_LEVEL[l - 1], ...(l >= 11 ? { mystic_arcanum: by([[11, 6], [13, 7], [15, 8], [17, 9]])(l) } : {}) }),
  },
  {
    id: 'wizard',
    hitDie: 6,
    saves: ['int', 'wis'],
    proficiencies: ['Simple Weapons'],
    spellcasting: 'int',
    subclass: ['evoker', 'Evoker', { 3: ['Evocation Savant', 'Potent Cantrip'], 6: ['Sculpt Spells'], 10: ['Empowered Evocation'], 14: ['Overchannel'] }],
    features: {
      1: ['Spellcasting', 'Ritual Adept', 'Arcane Recovery'],
      2: ['Scholar'],
      5: ['Memorize Spell'],
      18: ['Spell Mastery'],
      20: ['Signature Spells'],
    },
    asi: [4, 8, 12, 16],
    cantrips: by([[1, 3], [4, 4], [10, 5]]),
    prepared: (l) => [4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 18, 19, 21, 22, 23, 24, 25][l - 1],
    slots: full,
    extra: () => ({}),
  },
];

// ── What a class is trained in and starts with (its Core Traits table) ──

const coreRow = (rec, core, label) => {
  const f = rec.features.find((x) => x.name === core) ?? rec.features.find((x) => /^Core /.test(x.name));
  const m = new RegExp(`\\|${label}\\|([^|]+)\\|`).exec(f.text);
  return m ? tidy(m[1]) : '';
};

/** "Choose 2: Arcana, History, or Religion" → { choose: 2, from: [...] }. */
function skillsOf(text) {
  const m = /Choose (\d+): (.+)$/.exec(text);
  if (!m) throw new Error(`Skills? ${text}`);
  return { choose: Number(m[1]), from: m[2].replace(/,? or /, ', ').split(/,\s*/).map((s) => s.trim()).filter(Boolean) };
}

/** "Choose A or B: (A) Greataxe, 4 Handaxes, Explorer's Pack, and 15 GP; or (B) 75 GP" → one choice, each option its items (the gold said in the words). */
function equipmentOf(text) {
  const parts = [...text.matchAll(/\(([A-C])\)\s*([^;]+?)(?=;|$)/g)].map((m) => m[2].replace(/^or\s+/, '').trim());
  const options = parts.map((p) =>
    p
      .split(/,\s*(?:and\s+)?|\s+and\s+/)
      .map((s) => s.trim())
      .filter((s) => s && !/^\d+ GP$/.test(s))
      .map((s) => {
        const m = /^(\d+) (.+)$/.exec(s);
        const qty = m ? Number(m[1]) : 1;
        let name = m ? m[2] : s;
        if (qty > 1 && /s$/.test(name) && !/ss$/.test(name)) name = name.slice(0, -1);
        return { name, qty };
      }),
  );
  return [{ desc: text, options }];
}

const subclassSkip = /^(.+ Subclass(es)?|Ability Score Improvement|Epic Boon|Core .+ Traits|.+ Spell List|Cantrips Known|Eldritch Invocation Options|Metamagic Options)$/;

const out = CLASSES.map((c) => {
  const name = c.id[0].toUpperCase() + c.id.slice(1);
  const rec = record(name);
  const [subId, subName, subLevels] = c.subclass;
  const sub = record(subName);
  const trait = (r, entry) => {
    const [shown, from] = Array.isArray(entry) ? [entry[0], entry[1] ?? entry[0]] : [entry, entry];
    let text = words(r, shown, from);
    // The options a feature chooses from are listed apart in the records: Metamagic's go with it.
    if (shown === 'Metamagic') text = `${text}\n\n${words(r, 'Metamagic Options')}`;
    return { name: shown, text };
  };
  // Every feature of the record is somewhere in the table (or deliberately left out).
  const named = new Set(Object.values(c.features).flat().map((e) => (Array.isArray(e) ? (e[1] ?? e[0]) : e)));
  for (const f of rec.features) if (!subclassSkip.test(f.name) && !named.has(f.name)) throw new Error(`${name}'s ${f.name} (level ${f.level}) isn't in its table`);
  const skillsText = coreRow(rec, c.core, 'Skill Proficiencies');
  return {
    id: c.id,
    name,
    hitDie: c.hitDie,
    saves: c.saves,
    skillChoice: c.skills ?? skillsOf(skillsText),
    proficiencies: c.proficiencies,
    spellcasting: c.spellcasting,
    equipment: [],
    equipmentChoices: equipmentOf(coreRow(rec, c.core, 'Starting Equipment').replace(/^Choose [A-C, or]+:\s*/, (m) => m)),
    subclass: { id: subId, name: subName, text: tidy(sub.text), level: 3 },
    levels: Array.from({ length: 20 }, (_, i) => {
      const level = i + 1;
      const extra = c.extra(level);
      if (level === 19) extra.epic_boon = 1;
      return {
        level,
        features: (c.features[level] ?? []).map((e) => trait(rec, e)),
        asi: c.asi.includes(level),
        slots: c.slots ? c.slots(level) : null,
        cantrips: c.cantrips ? c.cantrips(level) : 0,
        // 2024: the Prepared Spells column (every caster prepares a set number; no ability modifier).
        spellsKnown: c.prepared ? c.prepared(level) : 0,
        extra,
      };
    }),
    subclassLevels: Object.entries(subLevels).map(([level, list]) => ({ level: Number(level), features: list.map((e) => trait(sub, e)) })),
  };
});

// ── Eldritch Invocations ────────────────────────────────────────────────

/**
 * The warlock's invocation options, from "Eldritch Invocation Options": a name, the words, and what
 * the prerequisite line says (a warlock level, another invocation, a damaging cantrip), whether it's
 * repeatable, and the spell it casts without a slot (and how often), where it has one.
 */
function invocations() {
  const text = words(record('Warlock'), 'Eldritch Invocation Options');
  const blocks = text.split(/^### /m).slice(1);
  return blocks.map((block) => {
    const [head, ...rest] = block.split('\n');
    const name = head.replace(/\*/g, '').trim();
    let body = rest.join('\n').trim();
    const pre = /^\*Prerequisite: ([^*]+)\*\s*/.exec(body);
    if (pre) body = body.slice(pre[0].length).trim();
    const req = pre?.[1] ?? '';
    const level = Number(/Level (\d+)\+ Warlock/.exec(req)?.[1] ?? 1);
    const requires = /, ([A-Z][\w' ]+?) Invocation/.exec(req)?.[1];
    const cantrip = /Cantrip That Deals Damage via an Attack Roll/.test(req) ? 'attack' : /Cantrip That Deals Damage/.test(req) ? 'damage' : undefined;
    const spell = /^You can cast \*([^*]+)\*/m.exec(body)?.[1] ?? /While you're in an area of Dim Light or Darkness, you can cast \*([^*]+)\*/.exec(body)?.[1] ?? /cast \*(Water Breathing)\* once/.exec(body)?.[1] ?? /^You learn the \*([^*]+)\* spell and can cast it/m.exec(body)?.[1];
    const once = /once without expending a spell slot\. You regain the ability to cast it in this way again when you finish a Long Rest/.test(body);
    return {
      name,
      text: body,
      level,
      ...(requires ? { requires } : {}),
      ...(cantrip ? { cantrip } : {}),
      ...(/\*\*Repeatable\.\*\*/.test(body) ? { repeatable: true } : {}),
      ...(spell ? { spell } : {}),
      ...(once ? { uses: 1 } : {}),
    };
  });
}

const inv = invocations();
writeFileSync(OUT, `${JSON.stringify({ classes: out, invocations: inv }, null, 1)}\n`);
console.log('classes', out.length, 'invocations', inv.length);
for (const c of out) console.log(c.name, `d${c.hitDie}`, c.saves.join('/'), c.subclass.name, 'skills', c.skillChoice.choose, c.skillChoice.from.length, 'equip', c.equipmentChoices[0].options.map((o) => o.length).join('/'));
