import { createContext } from 'react';
import type { TableResult } from './roll';

/**
 * Where the Library's random tables roll to besides the page: Play's window
 * gives its Library the table's chat (to everyone, or `hidden`: the GM only).
 * Elsewhere (the main window) there's none, and a roll stays on the page.
 */
export const TableChat = createContext<{ post: (result: TableResult, hidden: boolean) => void } | null>(null);
