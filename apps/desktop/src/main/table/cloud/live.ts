/**
 * live.ts — the rules of the table's live channel (`ballad-table:<space>`),
 * which the GM's computer (host.ts) and a player's (guest.ts) both keep.
 * Libretto's main/cloud/live.ts is the pattern: every message is a frame
 * (sealing.ts LiveFrame), sealed with its audience's key, signed by whoever
 * sent it (as the GM's signed roster has them), with a count that only goes
 * up within the sender's session; one sent too long ago, too big, or one too
 * many in a while isn't taken.
 *
 *   view       the GM's: records, as they're published (to the table, or one player)
 *   verdict    the GM's: a player's intents taken up to here, and the truth for one that wasn't taken as sent
 *   here       the GM's: their Ballad is running (and whether their Play window is open on the table)
 *   intent     a player's: what they'd like to happen, for the GM's computer to judge
 *   ask        a player's: what went live that they missed (by its number), to be sent again
 *   presence   a player's: they're at the table (and whether their Play window is open on it), or gone
 *   records, people   the server's: something was written, somebody came or went (nothing about what)
 */
import type { LiveFrame } from './sealing';

/** A live message: no bigger than this, at most IN_WINDOW in WINDOW ms (from one sender), sent no longer ago than FRESH. */
export const FRAME_MOST = 300 * 1024;
export const WINDOW = 5000;
export const IN_WINDOW = 200;
export const FRESH = 4 * 60_000;
/** The GM's Ballad says it's running every 10 s, and so does a player's: not heard from for this long, they aren't. */
export const AWAY_AFTER = 25_000;
export const PRESENCE_EVERY = 10_000;
/** How many of what went live to one audience the GM's computer keeps, to send again to somebody who missed it. */
export const RECENT_MOST = 200;
/** Every event the channel carries. */
export const LIVE_EVENTS = ['view', 'verdict', 'here', 'intent', 'ask', 'presence', 'records', 'people'] as const;

/** Whether something off the channel is shaped as a frame (what it says is still to be opened and checked). */
export const isLiveFrame = (x: unknown): x is LiveFrame => {
  const f = x as Partial<LiveFrame>;
  return typeof f === 'object' && f !== null && typeof f.d === 'string' && f.d.length <= FRAME_MOST * 1.4 && Number.isSafeInteger(f.e) && typeof f.a === 'string' && f.a.length <= 64 && typeof f.f === 'string' && /^[\w-]{8,64}$/.test(f.f) && Number.isSafeInteger(f.n) && f.n! > 0;
};
