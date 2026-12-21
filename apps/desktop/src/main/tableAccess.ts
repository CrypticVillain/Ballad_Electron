/**
 * tableAccess.ts — what a player may see of a campaign and change in it, as
 * a server would hold it (pure, with tests beside it; main/table.ts applies
 * it). The GM sees and changes everything. A player:
 *
 *   sees    none of the GM's random tables, only their own macros, no one
 *           else's whispers or the GM's hidden rolls in the chat, and the game
 *           log only as they may read it (what it changed: their own events')
 *   changes their own macros only; no random table; a scene, never its music,
 *           ambience or sound effects (the GM's); the chat as themselves (no
 *           roll on the GM's tables), never whom an entry is for
 */

type Rec = Record<string, unknown> & { accountId?: string; to?: string[]; playerText?: string | null; shown?: boolean; text?: string; card?: { kind?: string } };
type Change = { collection: string; id: string; record: unknown };

/** A scene's sound, the GM's alone to change. */
const SCENE_SOUND = ['music', 'nowPlaying', 'ambience', 'ambiencePlaying', 'soundboard', 'sounds'];

const mine = (r: Rec | null | undefined, me: string) => Boolean(r) && r!.accountId === me;

/** Whether a player sees a chat entry: everyone's, their own, one to them. */
const seesEntry = (e: Rec, me: string) => !e.to || e.accountId === me || e.to.includes(me);

/** Whether a player sees a game log event (play/table/events seesEvent, for a player). */
const seesEvent = (e: Rec, me: string) => (e.accountId === me ? true : e.to ? e.to.includes(me) : e.playerText !== null || Boolean(e.shown));

/** A campaign's records (by collection, then id) as a player (`me`) sees them. */
export function forPlayer(records: Record<string, unknown>, me: string): Record<string, unknown> {
  const out: Record<string, unknown> = { ...records };
  const each = (collection: string, fn: (r: Rec) => Rec | null) => {
    const list = records[collection] as Record<string, Rec> | undefined;
    if (!list) return;
    out[collection] = Object.fromEntries(Object.entries(list).flatMap(([id, r]) => {
      const kept = fn(r);
      return kept ? [[id, kept]] : [];
    }));
  };
  if (records.randomTables) out.randomTables = {};
  each('macros', (r) => (mine(r, me) ? r : null));
  each('tableLog', (r) => (seesEntry(r, me) ? r : null));
  each('gameLog', (r) => {
    if (!seesEvent(r, me)) return null;
    if (r.accountId === me) return r;
    // Another's event: its words as a player reads them, and nothing of what it changed.
    return { ...r, text: r.shown || r.playerText == null ? r.text : r.playerText, changes: [] };
  });
  return out;
}

/**
 * A player's changes, as the campaign takes them: what they may not change
 * left out (or, a scene, its sound kept as the GM has it). `stored`: the
 * record as the campaign has it now.
 */
export function fromPlayer(changes: Change[], me: string, stored: (collection: string, id: string) => Rec | null): Change[] {
  return changes.flatMap((c) => {
    const record = c.record as Rec | null;
    const now = stored(c.collection, c.id);
    if (c.collection === 'randomTables') return [];
    if (c.collection === 'macros') return (now ? mine(now, me) : true) && (record ? mine(record, me) : true) ? [c] : [];
    if (c.collection === 'playScenes') {
      if (!record || !now) return [];
      const kept = { ...record };
      for (const k of SCENE_SOUND) {
        if (k in now) kept[k] = now[k];
        else delete kept[k];
      }
      return [{ ...c, record: kept }];
    }
    if (c.collection === 'tableLog' || c.collection === 'gameLog') {
      // New: theirs, and (the chat) no roll on the GM's tables. Changed (a target's save on a card): who wrote it, and whom it's for, stay.
      if (!now) return record && mine(record, me) && record.card?.kind !== 'table' ? [c] : [];
      if (!record) return mine(now, me) ? [c] : [];
      const { to: _to, ...rest } = record;
      return [{ ...c, record: { ...rest, accountId: now.accountId, ...(now.to ? { to: now.to } : {}) } }];
    }
    return [c];
  });
}
