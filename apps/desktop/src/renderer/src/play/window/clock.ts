/**
 * Play → the table's clock, for its music: a track says when it started, and
 * every window plays it from where it is now since then. On one computer
 * that's this computer's clock; online (docs/shared-table.md, phase 3) it's
 * the server's (this computer's, plus the offset its Ballad measured when it
 * reached the table: main/table/cloud/server.ts measureClock), so the GM's
 * window and every player's hear the same moment.
 */

let offset = 0;

/** The server's time minus this computer's (ms): 0 at the one-computer table. */
export const setTableClock = (ms: number | undefined) => {
  offset = typeof ms === 'number' && Number.isFinite(ms) ? ms : 0;
};

/** The table's time now (ms). */
export const tableNow = (): number => Date.now() + offset;

/** The table's time now, as a record keeps it (when a track, a layer or a sound started). */
export const tableTime = (): string => new Date(tableNow()).toISOString();
