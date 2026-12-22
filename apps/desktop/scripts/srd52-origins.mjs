// Trims the SRD 5.2's character origins (species, backgrounds and feats: the Library's 'srd-2024' records,
// lib/library/open5e-*.json) into lib/rulesets/srd52/origins.json, for the 2024 character creator and Level Up.
// node scripts/srd52-origins.mjs [src/renderer/src/lib/library] [src/renderer/src/lib/rulesets/srd52]
//
// The words are the SRD's (CC-BY-4.0). What the text gives as a table or a list (Elven Lineages, Fiendish
// Legacies, Gnomish Lineage, Draconic Ancestors, Giant Ancestry) becomes options; what it says in a sentence
// (a background's equipment, a trait that starts at character level 5) is parsed, and every parse is checked
// below against what the SRD 5.2 says, so a changed record fails loudly instead of building something wrong.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [src = 'src/renderer/src/lib/library', out = 'src/renderer/src/lib/rulesets/srd52'] = process.argv.slice(2);
const load = (f) => JSON.parse(readFileSync(join(src, `open5e-${f}.json`), 'utf8')).filter((r) => r.src === 'srd-2024');
const slug = (s) => s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const ABILITY = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const fail = (msg) => {
  throw new Error(`srd52-origins: ${msg}`);
};
const check = (cond, msg) => cond || fail(msg);
const benefit = (r, name) => r.benefits.find((b) => b.name === name)?.text ?? fail(`${r.name} has no ${name}`);
const tableRows = (text) =>
  text
    .split('\n')
    .filter((l) => /^\|/.test(l.trim()) && !/^\|\s*-/.test(l.trim()))
    .slice(1)
    .map((l) =>
      l
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim()),
    );
const unstar = (s) => s.replace(/\*/g, '');

// ── Species ─────────────────────────────────────────────────────────────

const LINEAGE_TRAIT = { Elf: 'Elven Lineage', Tiefling: 'Fiendish Legacy', Gnome: 'Gnomish Lineage', Dragonborn: 'Draconic Ancestry', Goliath: 'Giant Ancestry' };

function lineageOptions(species, text) {
  if (species === 'Elf' || species === 'Tiefling') {
    return tableRows(text).map(([name, first, third, fifth]) => ({
      id: slug(name),
      name,
      text: first,
      ...(/Speed increases to (\d+)/.exec(first) ? { speed: Number(/Speed increases to (\d+)/.exec(first)[1]) } : {}),
      ...(/Darkvision increases to (\d+)/.exec(first) ? { darkvision: Number(/Darkvision increases to (\d+)/.exec(first)[1]) } : {}),
      ...(/Resistance to (\w+) damage/.exec(first) ? { resistance: /Resistance to (\w+) damage/.exec(first)[1] } : {}),
      cantrips: [/know the (.+?) cantrip/.exec(first)?.[1] ?? fail(`${name}: no cantrip`)],
      spells: [
        { level: 3, name: third },
        { level: 5, name: fifth },
      ],
    }));
  }
  if (species === 'Gnome') {
    return [...text.matchAll(/\*\*(.+?)\.\*\* (.+)/g)].map(([, name, body]) => ({
      id: slug(name),
      name,
      text: unstar(body),
      cantrips: [...(/know the (.+?) cantrips?/.exec(body)?.[1] ?? '').matchAll(/\*(.+?)\*/g)].map((m) => m[1]),
      // Forest Gnome: Speak with Animals, always prepared, cast without a slot as many times as the Proficiency Bonus.
      spells: /always have the \*(.+?)\* spell prepared/.test(body) ? [{ level: 1, name: /always have the \*(.+?)\* spell prepared/.exec(body)[1], uses: 'proficiency' }] : [],
    }));
  }
  if (species === 'Dragonborn') return tableRows(text).map(([dragon, type]) => ({ id: slug(dragon), name: dragon, text: `${type} damage`, damageType: type, cantrips: [], spells: [] }));
  if (species === 'Goliath') {
    return [...text.matchAll(/- \*\*(.+?) \((.+?)\)\*\*\. (.+)/g)].map(([, boon, giant, body]) => ({ id: slug(giant), name: giant, boon, text: body, cantrips: [], spells: [] }));
  }
  return null;
}

const species = load('species').map((r) => {
  const size = benefit(r, 'Size');
  const sizes = ['Medium', 'Small'].filter((s) => new RegExp(`\\b${s}\\b`).test(size));
  const lineageTrait = LINEAGE_TRAIT[r.name];
  const traits = r.benefits
    .filter((b) => b.name !== 'Size' && b.name !== 'Speed')
    .map((b) => {
      const level = /^(?:When you reach|Starting at) character level (\d+)/.exec(b.text)?.[1];
      return { name: b.name, text: b.text.replace(/\s+$/, ''), ...(level ? { level: Number(level) } : {}) };
    });
  return {
    id: slug(r.name),
    name: r.name,
    sizeText: size,
    sizes,
    speed: Number(/(\d+) feet/.exec(benefit(r, 'Speed'))?.[1] ?? fail(`${r.name}: speed`)),
    darkvision: Number(/Darkvision with a range of (\d+) feet/.exec(r.benefits.find((b) => b.name === 'Darkvision')?.text ?? '')?.[1] ?? 0),
    traits,
    lineage: lineageTrait ? { trait: lineageTrait, spellcasting: /spellcasting ability/.test(benefit(r, lineageTrait)), options: lineageOptions(r.name, benefit(r, lineageTrait)) } : null,
  };
});

// ── Backgrounds ─────────────────────────────────────────────────────────

/** SRD 5.2 gear names as the compendium's items have them (so weights and attacks are found). */
const ITEM = { Daggers: 'Dagger', Arrows: 'Arrow', Pouches: 'Pouch', Robe: 'Robes', "Traveler's Clothes": "Clothes, traveler's", 'Gaming Set (same as above)': 'Gaming Set' };
function gear(list) {
  return list.split(/,\s*/).map((part) => {
    const parchment = /^Parchment \((\d+) sheets\)$/.exec(part);
    if (parchment) return { name: 'Parchment (one sheet)', qty: Number(parchment[1]) };
    const m = /^(\d+) (.+)$/.exec(part);
    const name = m ? m[2] : part;
    return { name: ITEM[name] ?? name, qty: m ? Number(m[1]) : 1 };
  });
}

const backgrounds = load('backgrounds').map((r) => {
  const equipment = benefit(r, 'Equipment');
  const a = /\(A\) (.+?), (\d+) GP; or \(B\) (\d+) GP/.exec(equipment) ?? fail(`${r.name}: equipment`);
  const feat = benefit(r, 'Feat');
  const tool = benefit(r, 'Tool Proficiency');
  return {
    id: slug(r.name),
    name: r.name,
    abilities: benefit(r, 'Ability Scores')
      .split(/,\s*/)
      .map((n) => ABILITY[n.toLowerCase()] ?? fail(`${r.name}: ability ${n}`)),
    skills: benefit(r, 'Skill Proficiencies').split(/\s+and\s+/),
    tool: /^Choose one kind of (.+)$/.exec(tool)?.[1] ?? tool,
    toolChoice: /^Choose one kind of/.test(tool),
    feat: slug(feat.replace(/ \(.+\)$/, '')),
    ...(/\((.+)\)$/.exec(feat) ? { featList: /\((.+)\)$/.exec(feat)[1] } : {}),
    equipment: gear(a[1]),
    gold: Number(a[2]),
    otherGold: Number(a[3]),
  };
});

// ── Feats ───────────────────────────────────────────────────────────────

const feats = load('feats').map((r) => ({
  id: slug(r.name),
  name: r.name,
  category: r.kind,
  prerequisite: r.prerequisite || '',
  repeatable: r.benefits.some((b) => b.name === 'Repeatable'),
  text: [r.text && r.text !== 'You gain the following benefits.' ? r.text : '', ...r.benefits.map((b) => (b.name ? `${b.name}. ${b.text}` : b.text))].filter(Boolean).join('\n\n'),
  benefits: r.benefits.map((b) => ({ name: b.name, text: b.text })),
}));

// ── What the SRD 5.2 says, checked ──────────────────────────────────────

const by = (list, id) => list.find((x) => x.id === id) ?? fail(`no ${id}`);
const same = (a, b, what) => check(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} isn't ${JSON.stringify(b)}`);
same(species.map((s) => s.id), ['dragonborn', 'dwarf', 'elf', 'gnome', 'goliath', 'halfling', 'human', 'orc', 'tiefling'], 'species');
same(species.map((s) => [s.id, s.speed, s.sizes.join('/'), s.darkvision]), [
  ['dragonborn', 30, 'Medium', 60],
  ['dwarf', 30, 'Medium', 120],
  ['elf', 30, 'Medium', 60],
  ['gnome', 30, 'Small', 60],
  ['goliath', 35, 'Medium', 0],
  ['halfling', 30, 'Small', 0],
  ['human', 30, 'Medium/Small', 0],
  ['orc', 30, 'Medium', 120],
  ['tiefling', 30, 'Medium/Small', 60],
], 'size, speed and darkvision');
same(by(species, 'elf').lineage.options.map((o) => [o.name, o.cantrips, o.spells.map((s) => s.name), o.speed ?? null, o.darkvision ?? null]), [
  ['Drow', ['Dancing Lights'], ['Faerie Fire', 'Darkness'], null, 120],
  ['High Elf', ['Prestidigitation'], ['Detect Magic', 'Misty Step'], null, null],
  ['Wood Elf', ['Druidcraft'], ['Longstrider', 'Pass without Trace'], 35, null],
], 'Elven Lineages');
same(by(species, 'tiefling').lineage.options.map((o) => [o.name, o.resistance, o.cantrips, o.spells.map((s) => s.name)]), [
  ['Abyssal', 'Poison', ['Poison Spray'], ['Ray of Sickness', 'Hold Person']],
  ['Chthonic', 'Necrotic', ['Chill Touch'], ['False Life', 'Ray of Enfeeblement']],
  ['Infernal', 'Fire', ['Fire Bolt'], ['Hellish Rebuke', 'Darkness']],
], 'Fiendish Legacies');
same(by(species, 'gnome').lineage.options.map((o) => [o.name, o.cantrips, o.spells.map((s) => s.name)]), [
  ['Forest Gnome', ['Minor Illusion'], ['Speak with Animals']],
  ['Rock Gnome', ['Mending', 'Prestidigitation'], []],
], 'Gnomish Lineage');
same(by(species, 'dragonborn').lineage.options.map((o) => `${o.name} ${o.damageType}`), ['Black Acid', 'Blue Lightning', 'Brass Fire', 'Bronze Lightning', 'Copper Acid', 'Gold Fire', 'Green Poison', 'Red Fire', 'Silver Cold', 'White Cold'], 'Draconic Ancestors');
same(by(species, 'goliath').lineage.options.map((o) => o.boon), ["Cloud's Jaunt", "Fire's Burn", "Frost's Chill", "Hill's Tumble", "Stone's Endurance", "Storm's Thunder"], 'Giant Ancestry');
same(species.flatMap((s) => s.traits.filter((t) => t.level).map((t) => `${s.name}: ${t.name} ${t.level}`)), ['Dragonborn: Draconic Flight 5', 'Goliath: Large Form 5'], 'traits that start later');
same(backgrounds.map((b) => [b.id, b.abilities.join(), b.skills.join(), b.tool, b.feat, b.featList ?? '', b.gold, b.otherGold]), [
  ['acolyte', 'int,wis,cha', 'Insight,Religion', "Calligrapher's Supplies", 'magic-initiate', 'Cleric', 8, 50],
  ['criminal', 'dex,con,int', 'Sleight of Hand,Stealth', "Thieves' Tools", 'alert', '', 16, 50],
  ['sage', 'con,int,wis', 'Arcana,History', "Calligrapher's Supplies", 'magic-initiate', 'Wizard', 8, 50],
  ['soldier', 'str,dex,con', 'Athletics,Intimidation', 'Gaming Set', 'savage-attacker', '', 14, 50],
], 'backgrounds');
same(by(backgrounds, 'criminal').equipment, [{ name: 'Dagger', qty: 2 }, { name: "Thieves' Tools", qty: 1 }, { name: 'Crowbar', qty: 1 }, { name: 'Pouch', qty: 2 }, { name: "Clothes, traveler's", qty: 1 }], 'Criminal gear');
same(by(backgrounds, 'soldier').equipment.map((e) => `${e.qty} ${e.name}`), ['1 Spear', '1 Shortbow', '20 Arrow', '1 Gaming Set', "1 Healer's Kit", '1 Quiver', "1 Clothes, traveler's"], 'Soldier gear');
same(feats.map((f) => [f.id, f.category, f.prerequisite, f.repeatable]), [
  ['alert', 'Origin', '', false],
  ['magic-initiate', 'Origin', '', true],
  ['savage-attacker', 'Origin', '', false],
  ['skilled', 'Origin', '', true],
  ['ability-score-improvement', 'General', 'Level 4+', true],
  ['grappler', 'General', 'Level 4+, Strength or Dexterity 13+', false],
  ['archery', 'Fighting Style', 'Fighting Style Feature', false],
  ['defense', 'Fighting Style', 'Fighting Style Feature', false],
  ['great-weapon-fighting', 'Fighting Style', 'Fighting Style Feature', false],
  ['two-weapon-fighting', 'Fighting Style', 'Fighting Style Feature', false],
  ['boon-of-combat-prowess', 'Epic Boon', 'Level 19+', false],
  ['boon-of-dimensional-travel', 'Epic Boon', 'Level 19+', false],
  ['boon-of-fate', 'Epic Boon', 'Level 19+', false],
  ['boon-of-irresistible-offense', 'Epic Boon', 'Level 19+', false],
  ['boon-of-spell-recall', 'Epic Boon', 'Level 19+, Spellcasting Feature', false],
  ['boon-of-the-night-spirit', 'Epic Boon', 'Level 19+', false],
  ['boon-of-truesight', 'Epic Boon', 'Level 19+', false],
], 'feats');

writeFileSync(join(out, 'origins.json'), `${JSON.stringify({ species, backgrounds, feats }, null, 1)}\n`);
console.log(`origins.json: ${species.length} species, ${backgrounds.length} backgrounds, ${feats.length} feats`);
