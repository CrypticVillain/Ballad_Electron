import type { BaseRecord } from '@/lib/model';

/**
 * Tabletop → Library → Tables: a campaign's rollable random tables, the GM's
 * (rumors, encounters on the road, what's in a goblin's pockets). Each row
 * is picked by its weight (a row of 3 comes up three times as often as a row
 * of 1) or by a range on a die ("1–3" on a d20). A row's words can roll on
 * another table, `[[Table Name]]`, and roll dice, `{2d6}`. Rolled in the
 * Library, and in Play into the chat (`/table Name`). Rolling: ./roll.
 */
export type RandomTable = BaseRecord & {
  worldId: string;
  name: string;
  /** What it's for, for the GM. */
  notes?: string;
  /** How a row is picked: by its weight, or by its range on `die`. */
  mode: 'weight' | 'range';
  /** Ranges: the dice rolled ("d20", "2d6", "d100"). */
  die: string;
  rows: TableRow[];
};

export type TableRow = {
  id: string;
  text: string;
  /** By weight: how often (a whole number, 1 or more). */
  weight?: number;
  /** By range: the lowest and highest rolls that pick it. */
  from?: number;
  to?: number;
};
