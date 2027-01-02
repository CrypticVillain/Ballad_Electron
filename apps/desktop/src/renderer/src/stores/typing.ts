/**
 * typing.ts — which records somebody's typing in, in a field of their own (an entry's About, a card, a scene's note):
 * those save as you type, so the record changed while a key is being handled is the one. What sync brings for it waits
 * until you pause (stores/vault.ts takeSync), as it does for a scene's text (components/editor/open.ts).
 */

/** How long after the last key somebody's still taken to be typing. */
export const TYPING_MS = 5000;

let handling = false;
const typedAt = new Map<string, number>();

/** A key went into a field: what's changed before this turn is over was typed. */
export function keyed() {
  handling = true;
  setTimeout(() => (handling = false), 0);
}
if (typeof document !== 'undefined') document.addEventListener?.('input', keyed, true);

/** A record changed here (`<collection>/<id>`). */
export function changedHere(key: string) {
  if (handling) typedAt.set(key, Date.now());
}

export function typingIn(key: string): boolean {
  const at = typedAt.get(key);
  if (at === undefined) return false;
  if (Date.now() - at < TYPING_MS) return true;
  typedAt.delete(key);
  return false;
}
