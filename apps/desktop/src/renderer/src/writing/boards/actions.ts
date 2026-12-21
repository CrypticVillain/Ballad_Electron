import { byOrder, live, type Vault } from '@/lib/model';
import { useVault } from '@/stores/vault';
import { stamp } from '@/writing/common';
import { contentOf, emptyContent, type Board } from './model';

/** Boards: making, changing, copying and deleting them. */

const store = () => useVault.getState();

export const boardsOf = (vault: Vault, worldId: string): Board[] =>
  live(vault.boards)
    .filter((b) => b.worldId === worldId)
    .sort(byOrder);

export function createBoard(worldId: string, input: Partial<Board> = {}): Board {
  const mine = boardsOf(store().vault, worldId);
  const board: Board = { ...stamp(), worldId, name: '', order: mine.length ? Math.max(...mine.map((b) => b.order)) + 1 : 0, ...emptyContent(), ...input };
  store().put('boards', board);
  return board;
}

export const updateBoard = (id: string, changes: Partial<Board>) => store().patch('boards', id, changes);

export const duplicateBoard = (board: Board): Board => createBoard(board.worldId, { name: `${board.name || 'Untitled Board'} (Copy)`, ...structuredClone(contentOf(board)) });

export function deleteBoard(id: string): () => void {
  store().remove('boards', id);
  return () => store().restore('boards', id);
}
