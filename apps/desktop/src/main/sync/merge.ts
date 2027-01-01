/**
 * merge.ts — two changes to one record, brought together field by field (docs/writing-sync.md, decision 5, B). Used
 * from the start for a project's own record (its name, calendar, eras…), which is touched too often for "the newer
 * wins".
 */
import { canon } from '../../shared/canon';

const plain = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/**
 * `base`: what both were made from (undefined: not known). A field only one side changed is that side's; one both
 * changed is merged inside if it's an object, else the newer side's (`theirsNewer`). A list is taken whole.
 */
export function mergeFields(base: unknown, mine: Record<string, unknown>, theirs: Record<string, unknown>, theirsNewer: boolean): Record<string, unknown> {
  const from = plain(base) ? base : {};
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const [b, m, t] = [from[k], mine[k], theirs[k]];
    const [cb, cm, ct] = [canon(b), canon(m), canon(t)];
    const value = cm === ct || cm === cb ? t : ct === cb ? m : plain(m) && plain(t) ? mergeFields(b, m, t, theirsNewer) : theirsNewer ? t : m;
    if (value !== undefined) out[k] = value;
  }
  return out;
}
