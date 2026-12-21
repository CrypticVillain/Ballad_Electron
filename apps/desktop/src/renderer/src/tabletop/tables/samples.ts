import type { RandomTable } from './model';

/**
 * Tabletop → random tables: a few of Ballad's own, written for the app, to
 * start from or learn by (Add Sample Tables, in the Library's Tables). One
 * rolls on another by name, and rolls dice in its words.
 */
export type SampleTable = Pick<RandomTable, 'name' | 'notes' | 'mode' | 'die'> & { rows: { text: string; weight?: number; from?: number; to?: number }[] };

export const SAMPLE_TABLES: SampleTable[] = [
  {
    name: 'Tavern Rumors',
    notes: 'What the regulars say over a mug, true or not.',
    mode: 'range',
    die: 'd8',
    rows: [
      { from: 1, to: 1, text: 'The miller’s youngest swears she saw lights moving under the millpond.' },
      { from: 2, to: 2, text: 'A merchant paid in old coins, every one stamped with a queen nobody remembers.' },
      { from: 3, to: 3, text: 'The north bridge toll went up again, and the tollkeeper has a new, nervous friend.' },
      { from: 4, to: 4, text: 'Someone has been leaving bowls of milk on the chapel steps. The cats won’t touch them.' },
      { from: 5, to: 5, text: 'The blacksmith is buying silver, quietly, and paying too much for it.' },
      { from: 6, to: 6, text: 'A caravan was due {1d4+1} days ago. Its outriders were seen on the road, alone.' },
      { from: 7, to: 7, text: 'The old well in the square hums on still nights. Children dare each other to listen.' },
      { from: 8, to: 8, text: 'There’s a reward for a lost hound, and the notice has been torn down twice.' },
    ],
  },
  {
    name: 'Road Encounters',
    notes: 'Something met on a day’s travel. Roll once a day, or when the party lingers.',
    mode: 'range',
    die: '2d6',
    rows: [
      { from: 2, to: 2, text: 'A broken cart and no driver. In the cart: [[Pockets And Packs]].' },
      { from: 3, to: 4, text: '{1d4+2} wolves, thin from a hard season, trailing at a distance.' },
      { from: 5, to: 6, text: 'A peddler with a bad-tempered mule, selling [[Pockets And Packs]].' },
      { from: 7, to: 8, text: 'Nothing but the road. The weather turns: [[Road Weather]].' },
      { from: 9, to: 10, text: 'A patrol of {2d4} guards, asking everyone where they’re headed.' },
      { from: 11, to: 11, text: 'A shrine by the road, freshly tended, with an offering left that isn’t food.' },
      { from: 12, to: 12, text: 'A traveler who knows one of the party’s names, and won’t say how.' },
    ],
  },
  {
    name: 'Pockets And Packs',
    notes: 'What turns up in someone’s pockets or a pack.',
    mode: 'weight',
    die: 'd20',
    rows: [
      { weight: 4, text: '{2d6} copper coins and a button' },
      { weight: 3, text: 'a heel of bread wrapped in a letter nobody finished' },
      { weight: 3, text: 'a whittled wooden fox' },
      { weight: 2, text: 'a key on a red string' },
      { weight: 2, text: '{1d4} silver coins sewn into a hem' },
      { weight: 1, text: 'a map of a town that isn’t on any map' },
    ],
  },
  {
    name: 'Road Weather',
    mode: 'weight',
    die: 'd6',
    rows: [
      { weight: 3, text: 'clear and cold' },
      { weight: 2, text: 'a steady drizzle' },
      { weight: 1, text: 'fog thick enough to lose the road in' },
    ],
  },
];
