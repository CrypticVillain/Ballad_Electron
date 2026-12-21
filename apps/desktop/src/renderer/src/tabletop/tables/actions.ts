import { live, newId, now } from '@/lib/model';
import { useVault } from '@/stores/vault';
import type { RandomTable, TableRow } from './model';
import type { Pasted } from './import';
import { nextRange } from './roll';
import { SAMPLE_TABLES } from './samples';

/**
 * Tabletop → random tables: making, changing, duplicating and deleting a
 * campaign's tables, their rows, and Ballad's samples added in.
 */

const store = () => useVault.getState();
const stamp = () => {
  const t = now();
  return { id: newId(), createdAt: t, updatedAt: t, deletedAt: null };
};
const row = (r: Omit<TableRow, 'id'>): TableRow => ({ id: newId(), ...r });

export const tablesIn = (tables: Record<string, RandomTable>, worldId: string) =>
  live(tables)
    .filter((t) => t.worldId === worldId)
    .sort((a, b) => a.name.localeCompare(b.name));

/** A name no table of the campaign has yet: "New Table", "New Table 2"… */
function freeName(worldId: string, name: string): string {
  const taken = new Set(tablesIn(store().vault.randomTables, worldId).map((t) => t.name.trim().toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`.toLowerCase())) return `${name} ${i}`;
}

export function createTable(worldId: string, input: Partial<RandomTable> = {}): RandomTable {
  const table: RandomTable = {
    ...stamp(),
    worldId,
    mode: 'range',
    die: 'd6',
    rows: [row({ text: '', from: 1, to: 6 })],
    ...input,
    name: freeName(worldId, input.name?.trim() || 'New Table'),
  };
  store().put('randomTables', table);
  return table;
}

export const updateTable = (id: string, changes: Partial<RandomTable>) => store().patch('randomTables', id, changes);

export function duplicateTable(table: RandomTable): RandomTable {
  return createTable(table.worldId, { ...table, id: undefined, name: `${table.name} (Copy)`, rows: table.rows.map((r) => ({ ...r, id: newId() })) } as Partial<RandomTable>);
}

/** Deletes a table (to the Trash); returns its undo. */
export function deleteTable(id: string): () => void {
  store().remove('randomTables', id);
  return () => store().restore('randomTables', id);
}

/** A row added at the end: the next range, or a weight of 1. */
export function addRow(table: RandomTable) {
  updateTable(table.id, { rows: [...table.rows, row(table.mode === 'range' ? { text: '', ...nextRange(table.rows, table.die) } : { text: '', weight: 1 })] });
}

/** Rows pasted in: in place of the table's, or after them (`add`, when they're picked the same way). */
export function pasteRows(table: RandomTable, pasted: Pasted, add: boolean) {
  const rows = pasted.rows.map(row);
  if (add && pasted.mode === table.mode) return updateTable(table.id, { rows: [...table.rows, ...rows] });
  updateTable(table.id, { mode: pasted.mode, die: pasted.die ?? table.die, rows });
}

/** Ballad's sample tables, those the campaign doesn't have yet (by name). How many were added. */
export function addSampleTables(worldId: string): number {
  const have = new Set(tablesIn(store().vault.randomTables, worldId).map((t) => t.name.trim().toLowerCase()));
  let added = 0;
  for (const s of SAMPLE_TABLES) {
    if (have.has(s.name.toLowerCase())) continue;
    createTable(worldId, { ...s, rows: s.rows.map(row) });
    added++;
  }
  return added;
}
