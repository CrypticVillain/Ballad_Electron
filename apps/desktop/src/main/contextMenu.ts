/**
 * contextMenu.ts — the right-click menu on text: spelling suggestions for a
 * misspelled word (and Add To Dictionary), then Cut, Copy, Paste and Select
 * All in a field or the manuscript; Copy and Select All on selected text
 * elsewhere. The main window and Play's (window.ts, table.ts).
 *
 * The app's own right-click menus (Radix's, in the sidebars and lists) call
 * preventDefault on the page's contextmenu event, so Chromium never asks for
 * this one there. Anywhere else with nothing to offer, there's no menu.
 *
 * A test's run (focus.ts) builds the menu but never pops it up: a native
 * menu takes the focus.
 */
import { Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions } from 'electron';

/** What the menu is built from (ContextMenuParams' parts it reads). */
export type TextMenuParams = Pick<ContextMenuParams, 'isEditable' | 'selectionText' | 'misspelledWord' | 'dictionarySuggestions'> & {
  editFlags: Pick<ContextMenuParams['editFlags'], 'canCut' | 'canCopy' | 'canPaste' | 'canSelectAll'>;
};

export type TextMenuItem =
  | { kind: 'replace'; label: string; word: string }
  | { kind: 'learn'; label: string; word: string }
  | { kind: 'none'; label: string }
  | { kind: 'cut' | 'copy' | 'paste' | 'selectAll'; label: string; enabled: boolean }
  | { kind: 'separator' };

/** How many spelling suggestions the menu offers at most. */
const SUGGESTIONS = 6;

/** The menu for a right-click on text (empty: no menu there). */
export function textMenu(params: TextMenuParams): TextMenuItem[] {
  const flags = params.editFlags;
  if (params.isEditable) {
    const items: TextMenuItem[] = [];
    const word = params.misspelledWord.trim();
    if (word) {
      const suggestions = params.dictionarySuggestions.slice(0, SUGGESTIONS);
      if (suggestions.length) items.push(...suggestions.map((s) => ({ kind: 'replace' as const, label: s, word: s })));
      else items.push({ kind: 'none', label: 'No Suggestions' });
      items.push({ kind: 'learn', label: 'Add To Dictionary', word }, { kind: 'separator' });
    }
    items.push(
      { kind: 'cut', label: 'Cut', enabled: flags.canCut },
      { kind: 'copy', label: 'Copy', enabled: flags.canCopy },
      { kind: 'paste', label: 'Paste', enabled: flags.canPaste },
      { kind: 'separator' },
      { kind: 'selectAll', label: 'Select All', enabled: flags.canSelectAll },
    );
    return items;
  }
  if (params.selectionText.trim()) return [{ kind: 'copy', label: 'Copy', enabled: true }, { kind: 'separator' }, { kind: 'selectAll', label: 'Select All', enabled: flags.canSelectAll }];
  return [];
}

/** Whether to pop the menu up: something to offer, and not a test's run (it would take the focus). */
export const popsUp = (items: TextMenuItem[], noFocus: boolean) => items.length > 0 && !noFocus;

/** Electron's menu items for the menu, acting on `window`'s page. */
function template(items: TextMenuItem[], window: BrowserWindow): MenuItemConstructorOptions[] {
  const page = window.webContents;
  return items.map((item): MenuItemConstructorOptions => {
    switch (item.kind) {
      case 'separator':
        return { type: 'separator' };
      case 'none':
        return { label: item.label, enabled: false };
      case 'replace':
        return { label: item.label, click: () => page.replaceMisspelling(item.word) };
      case 'learn':
        return { label: item.label, click: () => page.session.addWordToSpellCheckerDictionary(item.word) };
      default:
        return { label: item.label, role: item.kind, enabled: item.enabled };
    }
  });
}

/** Gives a window's page the menu. */
export function attachTextMenu(window: BrowserWindow, noFocus: boolean) {
  window.webContents.on('context-menu', (_event, params) => {
    const items = textMenu(params);
    if (!popsUp(items, noFocus) || window.isDestroyed()) return;
    Menu.buildFromTemplate(template(items, window)).popup({ window });
  });
}
