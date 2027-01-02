/**
 * What a dialog's Save writes: only what was changed in it. The record can change while the dialog's
 * open (from another computer, or elsewhere in the app), and that isn't put back to how it was.
 */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The fields of a draft that aren't as they were when it was opened (one taken out is there, undefined). */
export function changedFields<T extends object>(opened: T, draft: T): Partial<T> {
  const keys = [...new Set([...Object.keys(opened), ...Object.keys(draft)])] as (keyof T)[];
  return Object.fromEntries(keys.filter((k) => !same(opened[k], draft[k])).map((k) => [k, draft[k]])) as Partial<T>;
}

/**
 * A list with one of its things edited: found as it is now (the same one, or the one of its name, nearest to
 * where it was), since the list may have changed too. One that's gone meanwhile is put back as it was saved,
 * if anything in it was changed.
 */
export function saveInList<T extends { name: string; id?: string }>(list: T[], index: number, opened: T, draft: T): T[] {
  const changes = changedFields(opened, draft);
  if (!Object.keys(changes).length) return list;
  const nearest = (is: (thing: T) => boolean) =>
    list.reduce((best, thing, i) => (is(thing) && (best < 0 || Math.abs(i - index) < Math.abs(best - index)) ? i : best), -1);
  let at = opened.id ? nearest((t) => t.id === opened.id) : nearest((t) => same(t, opened));
  if (at < 0 && !opened.id) at = nearest((t) => t.name === opened.name);
  return at < 0 ? [...list, draft] : list.map((t, i) => (i === at ? { ...t, ...changes } : t));
}
