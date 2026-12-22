// Corrections to the 5e-bits SRD 5.1 classes, checked against the SRD 5.1's own class tables. srd-classes.mjs applies
// them as it writes srd-classes.json; they can be applied to the JSON already written too (each is safe to run again):
// node scripts/srd-classes-fixes.mjs src/renderer/src/lib/compendium/srd-classes.json
// The texts added are in our own words (the SRD 5.1 is CC-BY-4.0; see the README's Credits).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const INVOCATIONS_KNOWN = { 2: 2, 5: 3, 7: 4, 9: 5, 12: 6, 15: 7, 18: 8 };

/** Fixes a list of classes as srd-classes.mjs makes them, in place; returns it. */
export function fixClasses(classes) {
  const cls = (id) => classes.find((c) => c.id === id);

  // The warlock's Invocations Known column: 2 at 2nd level, then one more at 5, 7, 9, 12, 15 and 18 (the data had 3 at 4th and 4 at 6th).
  let known = 0;
  for (const l of cls('warlock')?.levels ?? []) {
    known = INVOCATIONS_KNOWN[l.level] ?? known;
    l.extra.invocations_known = known;
  }

  // Domain Spells is a 1st-level feature; the data repeated it at 3, 5, 7 and 9 (where the spells come, not a feature of its own).
  for (const l of cls('cleric')?.levels ?? []) if (l.level > 1) l.features = l.features.filter((f) => f.name !== 'Domain Spells');

  // The monk's 9th level is an improvement of Unarmored Movement, not a second copy of it.
  const nine = cls('monk')?.levels.find((l) => l.level === 9)?.features.find((f) => f.name === 'Unarmored Movement');
  if (nine) Object.assign(nine, { name: 'Unarmored Movement improvement', text: 'On your turn you can move along vertical surfaces and across liquids without falling during the move, as long as you are wearing no armor and carrying no shield.' });

  // The Circle of the Land's Circle Spells (3rd level) aren't in the data: the spells depend on the land picked.
  const land = cls('druid');
  if (land && !land.subclassLevels.some((l) => l.features.some((f) => f.name === 'Circle Spells'))) {
    land.subclassLevels.push({
      level: 3,
      features: [
        {
          name: 'Circle Spells',
          text: 'Your bond with the land you chose (arctic, coast, desert, forest, grassland, mountain, swamp or the Underdark) grants you spells tied to it at 3rd, 5th, 7th and 9th level. You always have them prepared, they don’t count against the number of spells you prepare each day, and any that isn’t on the druid list is a druid spell for you.',
        },
      ],
    });
  }

  // Holy Nimbus can be used once per long rest (the data's text left that out); a subclass level with nothing at it goes.
  const nimbus = cls('paladin')?.subclassLevels.flatMap((l) => l.features).find((f) => f.name === 'Holy Nimbus');
  if (nimbus && !/long rest/.test(nimbus.text)) nimbus.text += '\n\nOnce you use this feature, you can’t use it again until you finish a long rest.';

  for (const c of classes) {
    c.subclassLevels = c.subclassLevels.filter((l) => l.features.length).sort((a, b) => a.level - b.level);
    // "Crossbows, light" reads as two proficiencies once they're listed with commas.
    c.proficiencies = c.proficiencies.map((p) => (p === 'Crossbows, light' ? 'Light crossbows' : p));
  }

  // The tools a bard and a monk pick (the data has them as choices it doesn't keep).
  const tools = { bard: 'Three musical instruments of your choice', monk: 'One type of artisan’s tools or one musical instrument of your choice' };
  for (const [id, line] of Object.entries(tools)) {
    const c = cls(id);
    if (c && !c.proficiencies.includes(line)) c.proficiencies.push(line);
  }
  return classes;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2];
  const data = JSON.parse(readFileSync(file, 'utf8'));
  fixClasses(data.classes);
  writeFileSync(file, JSON.stringify(data));
  console.log('fixed', data.classes.length, 'classes');
}
