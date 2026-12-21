import type { BaseRecord } from '@/lib/model';

/**
 * Play → macros: a saved chat command, or several lines of them (anything
 * the chat takes: rolls, /gr, /w, /em, /table, plain words), run from the
 * hotbar under the board. Each person's own: a player's in their campaign,
 * the GM's theirs, kept with the campaign (in its GM's vault, like the
 * chat). `@{str_mod}` puts in a value from the character's sheet, and
 * `?{Bonus|0}` asks for one as it runs (./expand).
 */
export type Macro = BaseRecord & {
  worldId: string;
  /** Whose it is (an account): only they see it, run it and change it. */
  accountId: string;
  name: string;
  /** The chat lines it sends, one per line. */
  text: string;
  icon?: MacroIcon;
  color?: MacroColor;
  /** Its place on the hotbar (the lowest first). */
  order: number;
};

export const MACRO_ICONS = ['dice', 'sword', 'shield', 'sparkles', 'flame', 'heart', 'skull', 'eye', 'footprints', 'message', 'zap', 'table'] as const;
export type MacroIcon = (typeof MACRO_ICONS)[number];

/** A macro's color: its button's edge and icon (the same in light and dark). */
export const MACRO_COLORS: Record<string, { label: string; value: string }> = {
  red: { label: 'Red', value: '#ef4444' },
  orange: { label: 'Orange', value: '#f97316' },
  yellow: { label: 'Yellow', value: '#eab308' },
  green: { label: 'Green', value: '#22c55e' },
  teal: { label: 'Teal', value: '#14b8a6' },
  blue: { label: 'Blue', value: '#3b82f6' },
  purple: { label: 'Purple', value: '#a855f7' },
  pink: { label: 'Pink', value: '#ec4899' },
};
export type MacroColor = keyof typeof MACRO_COLORS;
